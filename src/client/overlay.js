GC.define("overlay", function (require) {
  'use strict'
  const React = require('react')
  const E = React.createElement
  const { useRef, useEffect } = React
  const {
    NS, API_BASE, RECALC_DEBOUNCE_MS, RESCAN_THROTTLE_MS, GHOST_MAX_CHARS, PREDICT_IDLE_MS,
    PREDICT_MIN_PREFIX, PREDICT_CACHE_MAX, GHOST_COLOR_LOCAL, GHOST_COLOR_LLM, GHOST_COLOR_SUGGEST,
  } = require('constants')
  const engine = require('engine')
  const { complete, locateToken, applyQuality } = engine
  const tm = require('text-model')
  const { buildTextModel, caretCharOffset, rangeAtOffset, modelTextSlice, collectTextNodes } = tm
  const stores = require('stores')
  const { learnedStore, acceptedStore, markShown, markAccepted, learnFromText, sessionTexts, sessionSendCount, flushStores } = stores
  const dictionary = require('dictionary')
  const { getIndex, customCandidates, sessionDirectionEntries, getDirectionInfo } = dictionary
  const config = require('config')
  const { readEnabled, readModelEnabled, readFallbackEnabled, layerOn, keyMatches, currentKeyConfig } = config
  const context = require('context')
  const { harvestTranscriptFrom, routeForRequest, currentSessionId, conversationRunning } = context
  const runtime = require('runtime')
  const { messageOf, diagState, suggestDiag, refs, markIndexDirty } = runtime
/* ======================================================================
   GhostLayer — the overlay seat. Renders a display:none holder (the real
   ghost is a position:fixed span parked at the caret rect) and does all
   DOM work in ONE effect; the cleanup reverts every listener/observer/
   timer it created.
   ====================================================================== */

function GhostLayer() {
  const holderRef = useRef(null)
  useEffect(() => {
    return mountGhostLayer()
  }, [])
  return E('div', {
    ref: holderRef,
    'data-ghost-layer': '',
    'aria-hidden': 'true',
    style: { display: 'none' },
  })
}

function mountGhostLayer() {
  /* ---- per-mount state ---- */
  let ed = null                  /* the attached composer editor (contenteditable) */
  let ghostEl = null             /* position:fixed pale suggestion span */
  let composing = false          /* compositionstart ~ compositionend */
  let blurred = true
  let suppressEscape = false     /* set by Esc, cleared on typing */
  let inAccept = false           /* true while our own execCommand input fires */
  let recalcTimer = 0
  let rescanTimer = 0
  /* 回合结束后的三条建议: 以虚影呈现, Tab 接受 / Esc 切换 */
  let turnSuggestions = []
  let turnSuggestIndex = 0
  let turnGhostAt = -1
  let suggestTimer = 0
  let suggestWatch = 0
  let suggestSeq = 0
  let lastSuggestKey = ''
  let wasRunning = false
  let round = null               /* TAB cycling state: {list, index, start, end, inserted} */
  let lastCands = []
  let lastCaretOffset = -1       /* char offset of the caret in editor plain text */
  let lastTotal = 0              /* total plain-text length */
  let lastCaretRange = null      /* cloned collapsed Range at the caret */
  let lastHints = []             /* 词库命中 -> 作为约束喂给模型 */
  let newlinePending = false     /* Shift+Enter 之后: 在新光标处重新起预测 */
  let predictPending = false     /* 模型请求在途: 显示"思考中"指示 */
  let predictStartedAt = 0
  let llmCand = null             /* 模型预测候选: { text, at } — 词库未命中时的第二梯队 */
  let predictTimer = 0
  let predictSeq = 0
  let predictAbort = null
  const predictCache = new Map() /* prefix -> continuation text */
  let destroyed = false
  let edHandlers = null
  let mutationObserver = null
  let resizeObserver = null

  const onWindowDicts = () => {
    markIndexDirty()
    scheduleRecalc()
  }

  /* ---- tiny DOM helpers ---- */

  function editorComposing() {
    if (composing) return true
    if (ed === null) return false
    try { return ed.hasAttribute('data-composer-composing') } catch (error) { void error; return false }
  }

  function findEditor() {
    const found = document.querySelector('[data-composer-input]')
    if (found === null || found === undefined) return null
    if (typeof found.isContentEditable !== 'boolean' || found.isContentEditable === false) return null
    return found
  }

  /* Editor plain-text model: the offsets below count TEXT-NODE characters
     only (no synthetic block newlines), so token matching on the tail and
     offset→Range conversion stay mutually consistent. */

  /* placeholder 是渲染在 contenteditable 内部的灰色文字, 不是用户内容:
     不排除它, "输入框为空"永远不成立, 回合建议也就永远不触发。 */
  function isPlaceholderNode(node) {
    try {
      let element = node.parentElement
      if (element === null || element === undefined) {
        element = node.parentNode !== null && node.parentNode.nodeType === 1 ? node.parentNode : null
      }
      if (element === null) return false
      return element.closest('[data-composer-placeholder], [class*="placeholder"], [class*="Placeholder"]') !== null
    } catch (error) {
      void error
      return false
    }
  }

  function collectTextNodes(root) {
    const out = []
    try {
      const walker = document.createTreeWalker(root, window.NodeFilter ? window.NodeFilter.SHOW_TEXT : 4, null, false)
      let current = walker.nextNode()
      while (current !== null) {
        if (isPlaceholderNode(current) === false) out.push(current)
        current = walker.nextNode()
      }
    } catch (error) {
      void error
    }
    return out
  }

  /* 文本模型: 文本节点之外, 还要把 <br> 和块级元素边界计成换行。
     否则换行后的光标偏移会映射回上一行 —— 表现为"换行后没预测、
     预测还停在换行前、Tab 把文字插到上一行"。 */
  function buildTextModel(editor) {
    const atoms = []
    const boundaryOf = new Map()
    let total = 0
    const boundaryList = (element) => {
      let list = boundaryOf.get(element)
      if (list === undefined) {
        list = new Array(element.childNodes.length + 1).fill(0)
        boundaryOf.set(element, list)
      }
      return list
    }
    const pushText = (node) => {
      const len = node.data.length
      if (len === 0) return
      atoms.push({ kind: 'text', node, start: total, end: total + len })
      total += len
    }
    const pushBreak = (parent, index, after) => {
      atoms.push({ kind: 'break', parent, index, after: after === undefined ? null : after, start: total, end: total + 1 })
      total += 1
    }
    const walk = (element) => {
      const list = boundaryList(element)
      const children = element.childNodes
      for (let i = 0; i < children.length; i++) {
        const child = children[i]
        if (child.nodeType === 3) {
          list[i] = total
          pushText(child)
          continue
        }
        if (child.nodeType !== 1) continue
        if (isPlaceholderNode(child)) continue
        if (child.tagName === 'BR') {
          list[i] = total
          pushBreak(element, i + 1)
          continue
        }
        let display = 'block'
        try { display = window.getComputedStyle(child).display } catch (error) { void error }
        const isBlock = display !== 'inline' && display !== 'inline-block' && display !== 'contents' && display !== 'none'
        if (!isBlock) {
          list[i] = total
          walk(child)
          continue
        }
        /* 块级子节点前先补一个换行(与上一行分隔), 边界值取换行之后,
           这样光标落在块首时映射到"新行的开头"。 */
        if (total > 0) pushBreak(element, i, { parent: child, index: 0 })
        list[i] = total
        /* Lexical 的空白行是 <p><br></p>: 只算一个换行, 否则偏移会漂移 */
        const emptyLine = child.childNodes.length === 1 && child.firstChild !== null && child.firstChild.nodeName === 'BR'
        if (emptyLine) {
          const blockList = boundaryList(child)
          blockList[0] = total
          blockList[1] = total
          continue
        }
        walk(child)
      }
      list[children.length] = total
    }
    walk(editor)
    return { atoms, boundaryOf, total }
  }

  /* 光标 -> 纯文本偏移(含换行); -1 表示不在编辑器文本模型内 */
  function caretCharOffset(model, range) {
    const container = range.startContainer
    const offset = range.startOffset
    if (container.nodeType === 3) {
      for (const atom of model.atoms) {
        if (atom.kind === 'text' && atom.node === container) {
          return atom.start + Math.min(offset, atom.node.data.length)
        }
      }
      return -1
    }
    if (container.nodeType === 1) {
      const list = model.boundaryOf.get(container)
      if (list !== undefined && offset >= 0 && offset < list.length) return list[offset]
      return model.total
    }
    return -1
  }

  /* 纯文本偏移 -> 编辑器内的折叠 Range(换行原子映射到相邻边界) */
  function rangeAtOffset(editor, model, charOffset) {
    const range = document.createRange()
    const offset = Math.max(0, Math.min(charOffset, model.total))
    for (const atom of model.atoms) {
      if (offset < atom.start || offset > atom.end) continue
      if (atom.kind === 'text') {
        range.setStart(atom.node, Math.max(0, Math.min(offset - atom.start, atom.node.data.length)))
      } else if (offset >= atom.end && atom.after !== null && atom.after !== undefined) {
        /* 正好在换行之后: 落到下一段开头, 而不是上一段末尾 */
        range.setStart(atom.after.parent, Math.min(atom.after.index, atom.after.parent.childNodes.length))
      } else {
        range.setStart(atom.parent, Math.min(atom.index, atom.parent.childNodes.length))
      }
      range.setEnd(range.startContainer, range.startOffset)
      return range
    }
    const last = model.atoms[model.atoms.length - 1]
    if (last !== undefined) {
      if (last.kind === 'text') range.setStart(last.node, last.node.data.length)
      else if (last.after !== null && last.after !== undefined) range.setStart(last.after.parent, Math.min(last.after.index, last.after.parent.childNodes.length))
      else range.setStart(last.parent, Math.min(last.index, last.parent.childNodes.length))
    } else {
      range.setStart(editor, 0)
    }
    range.setEnd(range.startContainer, range.startOffset)
    return range
  }

  /* 光标矩形: 折叠 Range 在空段落里常返回全 0(没有文本可布局),
     此时退到"光标所在块元素的内容盒首行", 保证仍能定位虚影。 */
  function caretRectOf(range) {
    try {
      const direct = range.getBoundingClientRect()
      if (direct !== null && direct !== undefined && (direct.width + direct.height > 0 || direct.top !== 0)) return direct
      const rects = typeof range.getClientRects === 'function' ? range.getClientRects() : []
      if (rects.length > 0 && rects[0] !== null && (rects[0].width + rects[0].height > 0 || rects[0].top !== 0)) return rects[0]
    } catch (error) {
      void error
    }
    try {
      let node = range.startContainer
      while (node !== null && node !== undefined && node !== ed && node.nodeType === 3) node = node.parentNode
      while (node !== null && node !== undefined && node !== ed) {
        if (node.nodeType === 1) {
          let style = null
          try { style = window.getComputedStyle(node) } catch (error) { void error }
          const display = style === null ? 'block' : style.display
          if (display !== 'inline' && display !== 'contents' && display !== 'none') {
            const box = node.getBoundingClientRect()
            if (box.width > 0 || box.height > 0) {
              return {
                left: box.left + (style === null ? 0 : (parseFloat(style.paddingLeft) || 0)),
                top: box.top + (style === null ? 0 : (parseFloat(style.paddingTop) || 0)),
                height: style === null ? 18 : (parseFloat(style.lineHeight) || Math.max(14, box.height - 8)),
              }
            }
          }
        }
        node = node.parentNode
      }
    } catch (error) {
      void error
    }
    return editorStartRect()
  }

  /* 虚影定位优先用"实时选区"的光标矩形: 换行后的偏移落在换行原子上,
     由偏移重建的 Range 会退到上一段末尾(画到旧行)。实时 selection 才是真光标。 */
  function liveCaretRect(at) {
    /* 跟着光标: 只要实时选区落在编辑器内就用它的矩形。
       不再要求"偏移与请求时一致" —— 换行后偏移映射本就不可靠,
       这个等式会把绘制打回旧 Range, 于是画在上一行并与原文字重叠。 */
    try {
      const sel = window.getSelection()
      if (sel !== null && sel !== undefined && sel.rangeCount > 0 && ed !== null) {
        const live = sel.getRangeAt(0)
        if (live.collapsed === true && ed.contains(live.startContainer) === true) {
          const rect = caretRectOf(live)
          if (rect !== null) return ghostAnchorRect(live, rect)
        }
      }
    } catch (error) {
      void error
    }
    return lastCaretRange === null ? null : caretRectOf(lastCaretRange)
  }

  /* 光标前的文本(用 Range.toString(), 与用户所见一致):
     用来判断"预测结果是否还适用于当前光标", 彻底绕开字符偏移。 */
  function livePrefixText() {
    try {
      const sel = window.getSelection()
      if (sel === null || sel === undefined || ed === null) return null
      if (sel.rangeCount === 0) return null
      const live = sel.getRangeAt(0)
      if (live.collapsed !== true || ed.contains(live.startContainer) !== true) return null
      const range = document.createRange()
      range.setStart(ed, 0)
      range.setEnd(live.startContainer, live.startOffset)
      return range.toString()
    } catch (error) {
      void error
      return null
    }
  }

  /* 虚影的水平锚点 = 光标所在行的行尾(不是光标本身)。
     光标在行中间时不这样做, 一段不换行的虚影就会压在右侧原文上。 */
  function ghostAnchorRect(caretRange, knownCaretRect) {
    try {
      const caret = knownCaretRect === undefined ? caretRectOf(caretRange) : knownCaretRect
      if (caret === null || caret === undefined) return null
      if (ed === null) return caret
      const range = document.createRange()
      range.selectNodeContents(ed)
      const rects = range.getClientRects()
      let right = caret.left + (caret.width || 0)
      for (let i = 0; i < rects.length; i++) {
        const rect = rects[i]
        if (Math.abs(rect.top - caret.top) < 3 && rect.right > right) right = rect.right
      }
      return { left: right + 2, top: caret.top, height: caret.height || 18 }
    } catch (error) {
      void error
      return knownCaretRect === undefined ? null : knownCaretRect
    }
  }

  /* ---- ghost element ---- */

  function createGhost() {
    ghostEl = document.createElement('span')
    ghostEl.setAttribute('data-ghost-inline', '')
    ghostEl.setAttribute('aria-hidden', 'true')
    ghostEl.style.position = 'fixed'
    ghostEl.style.pointerEvents = 'none'
    ghostEl.style.zIndex = '30' /* 低于宿主弹层: 菜单/弹窗永远盖住虚影 */
    ghostEl.style.whiteSpace = 'pre'
    ghostEl.style.overflow = 'hidden'
    ghostEl.style.display = 'none'
    ghostEl.style.color = 'var(--dsw-alias-fg-muted, rgba(128,128,128,.55))'
    ghostEl.style.opacity = '0.85'
    document.body.appendChild(ghostEl)
  }

  function positionGhost(rect, insertText, tier) {
    if (ghostEl === null) return
    if (rect === null || rect === undefined) { hideNow(); return }
    try {
      const cs = window.getComputedStyle(ed, null)
      const items = ['fontFamily', 'fontSize', 'fontStyle', 'fontWeight', 'letterSpacing', 'wordSpacing']
      for (const item of items) ghostEl.style[item] = cs[item]
      const lineH = Number.isFinite(parseFloat(cs.lineHeight)) ? cs.lineHeight : (rect.height || 20) + 'px'
      ghostEl.style.lineHeight = lineH
      const shown = insertText.length > GHOST_MAX_CHARS ? insertText.slice(0, GHOST_MAX_CHARS) + '…' : insertText
      ghostEl.textContent = shown
      ghostEl.style.color = tier === 'llm' ? GHOST_COLOR_LLM : (tier === 'suggest' ? GHOST_COLOR_SUGGEST : GHOST_COLOR_LOCAL)
      ghostEl.setAttribute('data-ghost-tier', tier === 'pending' ? 'pending' : 'text')

      /* 夹在输入框内容区内: 行尾剩余空间不足就折到下一行行首,
         再不行就上移/裁剪 —— 否则整句会铺到卡片外面去。 */
      const edRect = ed.getBoundingClientRect()
      const padLeft = parseFloat(cs.paddingLeft) || 0
      const padRight = parseFloat(cs.paddingRight) || 0
      const padBottom = parseFloat(cs.paddingBottom) || 0
      const contentLeft = edRect.left + padLeft
      const contentRight = edRect.right - padRight
      const contentBottom = edRect.bottom - padBottom
      const linePx = parseFloat(lineH) || rect.height || 18
      let left = rect.left
      let top = rect.top
      const MIN_ROOM = 48
      if (left > contentRight - MIN_ROOM) {
        left = contentLeft
        top = rect.top + linePx
      }
      if (top + linePx > contentBottom) top = Math.max(edRect.top, contentBottom - linePx)
      if (left < contentLeft) left = contentLeft
      const maxWidth = Math.max(40, contentRight - left)
      ghostEl.style.left = left + 'px'
      ghostEl.style.top = top + 'px'
      ghostEl.style.maxWidth = maxWidth + 'px'
      ghostEl.style.display = 'block'
      ensureGhostStyle()
      setGhostActive(true) /* 虚影优先于 placeholder */
    } catch (error) {
      void error
      hideNow()
    }
  }

    /* "输入框为空"的判定: placeholder 已被排除, 这里再把零宽字符与空白视作空。 */
  function isEffectivelyEmpty(text) {
    return String(text === undefined || text === null ? '' : text).replace(/[\u200B-\u200D\uFEFF]/g, '').trim() === ''
  }

/* ---- 显示优先级: 宿主弹层 > IME > 我们的虚影 > placeholder ---- */

  /* 不依赖 selection 的全文读取(失焦时也能判断空/非空) */
  function editorTextOf() {
    try {
      if (ed === null) return ''
      const nodes = collectTextNodes(ed)
      let out = ''
      for (const node of nodes) out += node.data
      return out
    } catch (error) {
      void error
      return ''
    }
  }

  /* 编辑器起始处的矩形: 失焦没有 caret rect 时用它摆放虚影 */
  function editorStartRect() {
    try {
      if (ed === null) return null
      const range = document.createRange()
      range.setStart(ed, 0)
      range.collapse(true)
      let rect = range.getBoundingClientRect()
      if (rect === null || (rect.left === 0 && rect.top === 0)) {
        const box = ed.getBoundingClientRect()
        if (box.width <= 0 || box.height <= 0) return null
        rect = { left: box.left + 10, top: box.top + 10, height: Math.max(16, box.height - 20) }
      }
      return rect
    } catch (error) {
      void error
      return null
    }
  }

  /* placeholder 与虚影共用同一位置: 虚影可见时藏起 placeholder, 消失后恢复。
     用注入样式 + 卡片属性开关实现, 不改宿主 DOM 结构。 */
  let ghostStyleEl = null

  function ensureGhostStyle() {
    if (ghostStyleEl !== null) return
    try {
      ghostStyleEl = document.createElement('style')
      ghostStyleEl.setAttribute('data-ghost-style', '')
      ghostStyleEl.textContent = [
        '[data-ghost-active="1"] [data-composer-placeholder]{visibility:hidden !important;}',
        '@keyframes ghost-thinking-pulse{0%,100%{opacity:.25}50%{opacity:.8}}',
        '[data-ghost-inline=""][data-ghost-tier="pending"]{animation:ghost-thinking-pulse 1s ease-in-out infinite;}',
      ].join('\n')
      document.head.appendChild(ghostStyleEl)
    } catch (error) {
      void error
      ghostStyleEl = null
    }
  }

  function setGhostActive(on) {
    const card = ed !== null ? ed.closest('[data-composer-card]') : null
    if (card === null) return
    try {
      if (on === true) card.setAttribute('data-ghost-active', '1')
      else card.removeAttribute('data-ghost-active')
    } catch (error) {
      void error
    }
  }

  /* 宿主交互层是否占用输入框区域(斜杠菜单/命令弹窗/审批/对话框)。
     只要存在可见的 listbox/dialog/menu(排除自身节点), 虚影让位。 */
  function hostOverlayBusy() {
    try {
      const nodes = document.querySelectorAll('[role="listbox"], [role="dialog"], [role="menu"], [role="alertdialog"]')
      for (const node of nodes) {
        if (node.getAttribute('data-ghost-inline') !== null) continue
        if (node.closest('[data-ghost-layer]') !== null) continue
        const rect = node.getBoundingClientRect()
        if (rect.width > 0 && rect.height > 0) return true
      }
      return false
    } catch (error) {
      void error
      return false
    }
  }

  /* ---- model prediction tier (词库未命中时的异步第二梯队) ---- */

  function cancelPredict() {
    if (predictTimer) { clearTimeout(predictTimer); predictTimer = 0 }
    predictPending = false
    predictSeq += 1 /* 在途结果作废 */
    if (predictAbort !== null) {
      try { predictAbort.abort() } catch (error) { void error }
      predictAbort = null
    }
  }

  function harvestTranscript() {
    return harvestTranscriptFrom(document)
  }

  function currentLlmText() {
    if (llmCand === null) return null
    const list = llmCand.list
    if (!Array.isArray(list) || list.length === 0) return null
    const index = Math.min(Math.max(llmCand.index, 0), list.length - 1)
    return typeof list[index] === 'string' ? list[index] : null
  }

  function applyLlmResult(at, seq, data) {
    if (layerOn('llm') !== true) return
    if (seq !== predictSeq) return /* 已被更新的输入作废 */
    if (destroyed || ed === null || ghostEl === null) return
    /* 新鲜度判定: 优先比较"光标前文本"(与所见一致), 偏移仅兜底 */
    const liveNow = livePrefixText()
    let lateTrim = ''
    if (liveNow !== null && pendingPrefix !== null && liveNow !== pendingPrefix) {
      if (liveNow.startsWith(pendingPrefix) === true) {
        /* 请求发出后用户又打了几个字: 若结果仍以这些字开头, 裁掉继续用 */
        lateTrim = liveNow.slice(pendingPrefix.length)
      } else {
        console.debug('[dsh-ghost-completion] predict dropped (caret moved)', JSON.stringify({ liveTail: liveNow.slice(-12), reqTail: pendingPrefix.slice(-12) }))
        return /* 用户已改动(删字/换行) */
      }
    }
    if (liveNow === null && (lastCaretOffset !== at || lastCaretRange === null)) return
    if (suppressEscape) return /* Esc 之后不主动弹回 */
    let incoming = Array.isArray(data.candidates) && data.candidates.length > 0
      ? data.candidates.filter((item) => typeof item === 'string' && item.trim() !== '')
      : (typeof data.text === 'string' && data.text.trim() !== '' ? [data.text] : [])
    if (lateTrim !== '') {
      incoming = incoming
        .filter((item) => item.startsWith(lateTrim) === true)
        .map((item) => item.slice(lateTrim.length))
        .filter((item) => item !== '')
    }
    if (incoming.length === 0) return
    const first = incoming[0]
    /* 词库已并入预测: 模型结果直接接管, 不再和词库候选比长短 */
    const provisional = lastCands.length > 0 ? lastCands[0].insert : null
    if (provisional !== null && provisional === first) return /* 与当前虚影相同, 无需重绘 */
    if (blurred || !readEnabled() || editorComposing()) return
    llmCand = {
      list: incoming.slice(0, 3),
      index: 0,
      at,
      base: liveNow !== null ? liveNow : (pendingPrefix !== null ? pendingPrefix : ''),
    }
    const rect = liveCaretRect(at)
    if (rect === null) { hideNow(); return } /* 画不出但候选保留, Tab 仍可接受 */
    markShown(first, 'llm')
    positionGhost(rect, first, 'llm')
  }

  /* Esc 的第二层语义: 模型候选有多个时先换下一个候选, 换完再隐藏 */
  function cycleLlmCandidate() {
    if (llmCand === null) return false
    const list = llmCand.list
    if (!Array.isArray(list) || list.length < 2) return false
    llmCand.index = (llmCand.index + 1) % list.length
    const rect = liveCaretRect(llmCand.at)
    if (rect === null) return true /* 已切换, 只是暂时画不出 */
    markShown(list[llmCand.index], 'llm')
    positionGhost(rect, list[llmCand.index], 'llm')
    return true
  }

  /* 运行时快照(排障用): 文本模型原子 / 光标 / 轮次 / 虚影 */
  function dumpState() {
    const out = {}
    try {
      out.innerHTML = ed === null ? '' : String(ed.innerHTML || '').slice(0, 500)
      const model = ed === null ? null : buildTextModel(ed)
      if (model !== null) {
        out.atoms = model.atoms.slice(0, 40).map((atom) => (
          atom.kind === 'text'
            ? 'T' + atom.start + ':' + JSON.stringify(atom.node.data.slice(0, 24))
            : 'B' + atom.start
        ))
        out.total = model.total
        out.text = modelTextSlice(model, 0, model.total).slice(0, 160)
      }
      out.caret = lastCaretOffset
      out.selectionAnchor = (() => {
        try {
          const sel = window.getSelection()
          if (sel === null || sel.rangeCount === 0) return null
          const node = sel.getRangeAt(0).startContainer
          return { nodeType: node.nodeType, name: node.nodeName, offset: sel.getRangeAt(0).startOffset }
        } catch (error) { return String(error) }
      })()
      out.round = round === null ? null : { index: round.index, len: round.list.length, start: round.start, end: round.end, inserted: String(round.inserted).slice(0, 24) }
      out.cands = lastCands.slice(0, 4).map((cand) => ({ insert: cand.insert, layer: cand.layer }))
      out.llm = llmCand === null ? null : { index: llmCand.index, at: llmCand.at, text: String(currentLlmText() || '').slice(0, 40) }
      out.turn = Array.isArray(turnSuggestions) ? turnSuggestions.length : -1
      out.newlinePending = newlinePending
      out.lastAccept = lastAccept === null ? null : Object.assign({}, lastAccept, { agoMs: Date.now() - lastAccept.at2 })
      out.ghost = ghostEl === null ? 'none' : (ghostEl.style.display + '|' + String(ghostEl.textContent || '').slice(0, 40))
    } catch (error) {
      out.error = error instanceof Error ? error.message : String(error)
    }
    return out
  }

  /* Shift+Enter 换行后: 旧的轮次/虚影都基于上一行, 必须整组丢弃,
     等 Lexical 把新段落插好(DOM 稳定)后按"新光标"重新预测。
     这样不依赖对文本块结构的推断, 换行实现怎么变都不影响。 */
  function reanchorAfterNewline() {
    round = null
    llmCand = null
    lastCands = []
    lastHints = []
    suppressEscape = false
    cancelPredict()
    hideNow()
    const again = () => {
      if (destroyed) return
      recalcNow()
    }
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(again)
    } else {
      setTimeout(again, 0)
    }
    /* Lexical 的段落插入时机不确定(可能晚于一次 rAF): 在 400ms 窗口内
       连续以"最新光标"重算, 每次都会按当前文本决定候选/预测。 */
    for (const delay of [50, 120, 250, 400]) setTimeout(again, delay)
  }

  /* Copilot 式消费: 用户继续打字且打的字与虚影开头一致时,
     逐步把虚影已经"猜到"的那几个字吃掉, 剩余部分位置与内容不变,
     直到按 Tab 接受或打偏(不一致就丢弃)。纯字符串比较, 不依赖偏移。 */
  function tryConsumeLlmGhost() {
    if (llmCand === null) return null
    const now = livePrefixText()
    if (now === null) return null
    const base = typeof llmCand.base === 'string' ? llmCand.base : ''
    if (now === base) return null
    if (now.startsWith(base) !== true) return '' /* 删字/移动光标: 放弃 */
    const typed = now.slice(base.length)
    if (typed === '') return null
    const remaining = []
    for (const item of llmCand.list) {
      if (typeof item !== 'string' || item.startsWith(typed) !== true) return ''
      remaining.push(item.slice(typed.length))
    }
    const first = remaining[0]
    if (first === undefined || first === '') return '' /* 已经全部打完 */
    llmCand = { list: remaining, index: 0, at: lastCaretOffset, base: now }
    return first
  }

  function schedulePredict(prefix, at, delay, allowEmpty) {
    if (layerOn('llm') !== true) return
    if (!readModelEnabled()) return
    const empty = typeof prefix !== 'string' || isEffectivelyEmpty(prefix)
    if (empty) {
      if (allowEmpty !== true) return
    } else if (prefix.length < PREDICT_MIN_PREFIX) return
    /* 命令层场景词库必然独占, 不浪费模型调用 */
    if (/\/[\w]*$/.test(prefix)) return
    if (predictTimer) { clearTimeout(predictTimer); predictTimer = 0 }
    if (predictAbort !== null) { try { predictAbort.abort() } catch (error) { void error } predictAbort = null }
    const seq = ++predictSeq
    predictTimer = setTimeout(() => {
      predictTimer = 0
      firePredict(prefix, at, seq)
    }, typeof delay === 'number' && delay > 0 ? delay : PREDICT_IDLE_MS)
  }

  let pendingPrefix = null

  function firePredict(prefix, at, seq) {
    predictPending = true
    predictStartedAt = Date.now()
    pendingPrefix = livePrefixText() === null ? prefix : livePrefixText()
    /* 缓存键带上下文指纹: 同样的 draft 但对话推进了, 不能复用旧预测 */
    const transcript = harvestTranscript()
    diagState.lastPredictAt = Date.now()
    diagState.lastPrefixLen = typeof prefix === 'string' ? prefix.length : 0
    diagState.lastTranscriptCount = transcript.length
    diagState.lastTranscriptChars = transcript.reduce((sum, item) => sum + item.text.length, 0)
    const fingerprint = transcript.map((item) => item.text.length).join(",")
    const cacheKey = prefix + "#" + transcript.length + ":" + fingerprint
    const cached = predictCache.get(cacheKey)
    if (cached !== undefined) { applyLlmResult(at, seq, cached); return }
    try {
      predictAbort = new AbortController()
      const controller = predictAbort
      fetch(API_BASE + '/predict', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        /* context: 真实对话历史(transcript) + 会话方向 + 新窗口先验 */
        body: JSON.stringify({
          prefix,
          context: {
            sessionId: currentSessionId(),
            route: routeForRequest(),
            fallback: readFallbackEnabled() ? 'same-provider' : 'none',
            hints: lastHints,
            transcript,
            recent: sessionTexts.slice(-3),
            fresh: sessionSendCount <= 0,
            direction: getDirectionInfo(),
          },
        }),
        signal: controller.signal,
      }).then((resp) => {
        if (!resp.ok) throw new Error('HTTP ' + resp.status)
        return resp.json()
      }).then((body) => {
        if (predictAbort === controller) predictAbort = null
        if (body === null || typeof body !== 'object' || body.ok !== true) return
        const data = body.data !== null && typeof body.data === 'object' ? body.data : {}
        const text = typeof data.text === 'string' ? data.text : ''
        const candidates = Array.isArray(data.candidates)
          ? data.candidates.filter((item) => typeof item === 'string' && item.trim() !== '')
          : []
        if (candidates.length === 0 && text === '') return
        const payload = { text, candidates: candidates.length > 0 ? candidates : [text] }
        predictCache.set(cacheKey, payload)
        if (predictCache.size > PREDICT_CACHE_MAX) {
          const oldest = predictCache.keys().next().value
          if (oldest !== undefined) predictCache.delete(oldest)
        }
        diagState.lastCandidates = payload.candidates.length
        diagState.lastError = ''
        console.debug('[dsh-ghost-completion] predict ok', JSON.stringify({ transcript: diagState.lastTranscriptCount, chars: diagState.lastTranscriptChars, cands: payload.candidates.length }))
        predictPending = false
        applyLlmResult(at, seq, payload)
        if (destroyed === false) recalcSoon()
      }).catch((error) => {
        predictPending = false
        if (destroyed === false) recalcSoon()
        if (predictAbort === controller) predictAbort = null
        if (error !== null && typeof error === 'object' && error.name === 'AbortError') return
        /* 静默降级: 模型层失败只影响第二梯队, 词库层不受影响 */
      })
    } catch (error) {
      void error
      predictAbort = null
    }
  }

  /* 所述路径统一的重复守卫: 光标前文已经以这段内容结尾就不再插入。
     这是"这样这样这样"这类重复的兜底(无论来自词库、模型还是回合建议)。 */
  let lastAccept = null

  function insertRepeated(model, at, text, path) {
    try {
      const beforeText = modelTextSlice(model, 0, at).replace(/\s+$/, '')
      const probe = String(text).replace(/\s+$/, '')
      if (probe !== '' && beforeText.endsWith(probe) === true) {
        lastAccept = { path, at, text: probe.slice(0, 24), skipped: true, at2: Date.now() }
        console.debug('[dsh-ghost-completion] skip repeated insert', path)
        return true /* 视为已处理: 不再插入, 也不落到宿主默认行为 */
      }
    } catch (error) {
      void error
    }
    lastAccept = { path, at, text: String(text).slice(0, 24), skipped: false, at2: Date.now() }
    return false
  }

  function acceptLlmCand(model) {
    if (llmCand === null || lastCaretOffset !== llmCand.at) { llmCand = null; return false }
    const insert = currentLlmText()
    if (insert === null) { llmCand = null; return false }
    if (insertRepeated(model, llmCand.at, insert, 'llm') === true) {
      llmCand = null
      hideNow()
      return true
    }
    const space = startsCjk(insert) ? '' : ' '
    const replacement = insert + space
    const ok = insertReplacing(model, llmCand.at, llmCand.at, replacement)
    if (!ok) { llmCand = null; return false }
    round = { list: [{ insert }], index: 0, start: llmCand.at, end: llmCand.at + replacement.length, inserted: replacement }
    markAccepted(insert, 'llm')
    llmCand = null
    suppressEscape = false
    /* 链式续写: 用户选定了一整句, 立刻基于"已接受的新文本"预测下一句 —
       短延迟, 不等 400ms 完整停顿 */
    const endOffset = round.end
    recalcSoon()
    const chainModel = buildTextModel(ed)
    const chainPrefix = modelTextSlice(chainModel, 0, endOffset)
    schedulePredict(chainPrefix, endOffset, 250)
    return true
  }

  function hideNow() {
    if (ghostEl !== null) ghostEl.style.display = 'none'
    setGhostActive(false) /* 虚影隐藏 -> placeholder 恢复 */
  }

  /* ---- recalculation ---- */

  function recalcNow() {
    if (destroyed) return
    if (ed === null || ghostEl === null) { scheduleRescan(); return }
    if (!ed.isConnected) { detach(); scheduleRescan(); return }
    if (editorComposing()) { hideNow(); return }  /* IME 组合期间隐藏虚影 */
    if (hostOverlayBusy()) { hideNow(); return }  /* 宿主菜单/弹窗打开时让位 */
    /* 空输入框 + 有回合建议: 即使输入框没聚焦也展示(这是"邀请下一步") */
    if (layerOn('suggest') === true && readEnabled() && !suppressEscape && !conversationRunning() && isEffectivelyEmpty(editorTextOf())) {
      const turnTextIdle = currentTurnText()
      if (turnTextIdle !== null) {
        const startRect = editorStartRect()
        if (startRect !== null) {
          turnGhostAt = 0
          markShown(turnTextIdle, 'suggest')
          positionGhost(startRect, turnTextIdle, 'suggest')
          return
        }
      }
    }
    const enabled = readEnabled()
    const hiddenBase = !enabled || blurred || suppressEscape
    let sel = null
    try { sel = window.getSelection() } catch (error) { void error }
    if (hiddenBase || sel === null || sel.rangeCount === 0) { hideNow(); return }
    const range = sel.getRangeAt(0)
    if (range.collapsed === false) { hideNow(); return } /* 选区非空不显示 */
    if (ed.contains(range.startContainer) === false) { hideNow(); return }
    const model = buildTextModel(ed)
    const at = caretCharOffset(model, range)
    lastTotal = model.total
    lastCaretOffset = at
    lastCaretRange = at >= 0 ? rangeAtOffset(ed, model, at) : null
    if (at < 0) { hideNow(); return }
    /* 光标矩形: 空段落可能拿不到, 拿不到只是不画虚影, 预测仍要继续 */
    const rect = ghostAnchorRect(range) /* 行尾锚点, 不压原文 */
    /* TAB 轮次存续: 刚接受过且光标未动 → 保留 round, 本轮不重复显示,
       下一次 TAB 由 round.list 换下一个候选 */
    if (round !== null) {
      const intact = at === round.end && modelTextSlice(model, round.start, round.end) === round.inserted
      if (intact) {
        /* 接受后又来了链式预测: 它已经显示在同一光标处, 不能被清掉,
           否则下一次 Tab 就无处可接受(会落到宿主默认处理)。 */
        const freshLlm = llmCand !== null && llmCand.at === at ? currentLlmText() : null
        if (freshLlm === null) { llmCand = null; hideNow() }
        return
      }
      round = null
    }
    if (hiddenBase) { hideNow(); return }
    /* 1) 已显示的模型虚影能否被新输入"吃掉"一部分 */
    const consumed = tryConsumeLlmGhost()
    if (consumed !== null && consumed !== '') {
      positionGhost(rect, consumed, 'llm')
      return
    }
    if (consumed === '') llmCand = null

    const before = modelTextSlice(model, 0, at)
    /* 方向层候选排最前 + 飞轮质量重排: 与词库重复的条目由 complete 去重
       时保留方向层的 weight 1, 接受过 personal stats 的条目跨层冒泡 */
    const cands = complete(customCandidates().concat(sessionDirectionEntries()).concat(applyQuality(getIndex(), acceptedStore)), before, before.length)
      .filter((cand) => layerOn(cand.layer) !== false)
    lastCands = cands
    if (cands.length === 0) {
      hideNow()
      lastHints = [] /* 空输入: 没有词库约束 */
      /* 回合结束后的三条建议: 空输入框时以虚影呈现, Tab 接受 / Esc 切换 */
      if (layerOn('suggest') === true && isEffectivelyEmpty(before) && !conversationRunning()) {
        const turnText = currentTurnText()
        if (turnText !== null) {
          turnGhostAt = at
          markShown(turnText, 'suggest')
          positionGhost(rect, turnText, 'suggest')
          return
        }
      }
      const kept = llmCand !== null && llmCand.at === at ? currentLlmText() : null
      if (kept !== null) {
        /* 已有模型预测且光标未动: 保留显示, 不重发请求 */
        positionGhost(rect, kept, 'llm')
        return
      }
      /* 2) 模型请求在途且暂时没有内容: 给一个"还在思考"的脉冲指示 */
      if (predictPending === true && Date.now() - predictStartedAt > 120) {
        positionGhost(rect, '···', 'pending')
        return
      }
      llmCand = null
      /* 空输入框也预测: 用户刚清空/刚聚焦, 预测"接下来会打的第一句话" */
      const emptyDraft = isEffectivelyEmpty(before) && !conversationRunning()
      /* 空输入框且没有暖色建议时才预测开场语; 有建议就让建议唱主角 */
      if (emptyDraft === false || turnSuggestions.length === 0) {
        console.debug('[dsh-ghost-completion] schedule predict', JSON.stringify({ at, len: before.length, tail: before.slice(-8), empty: emptyDraft, hasRect: rect !== null }))
        schedulePredict(before, at, emptyDraft ? 700 : PREDICT_IDLE_MS, emptyDraft)
      }
      return
    }
    /* 模型整句已在同一光标位置显示: 它是最终结果, 不要被词库临时值覆盖 */
    const keptLlm = llmCand !== null && llmCand.at === at ? currentLlmText() : null
    if (keptLlm !== null) {
      markShown(keptLlm, 'llm')
      positionGhost(rect, keptLlm, 'llm')
      return
    }
    llmCand = null
    /* 词库命中先即时显示(与模型层同一档颜色: 用户看到的就是"预测"),
       随后模型带着这些候选作为约束给出整句并接管虚影 */
    positionGhost(rect, cands[0].insert, 'llm')
    const shownToken = locateToken(before, before.length)
    const tokenText = shownToken === null ? '' : before.slice(shownToken.start)
    if (shownToken !== null) markShown(tokenText + cands[0].insert, cands[0].layer)
    lastHints = cands.slice(0, 3).map((entry) => tokenText + entry.insert)
    schedulePredict(before, at, 250) /* 短停顿即请求模型, 词库候选作为正向约束 */
  }

  function modelTextSlice(model, start, end) {
    let out = ''
    for (const atom of model.atoms) {
      if (atom.end <= start) continue
      if (atom.start >= end) break
      if (atom.kind === 'break') { out += '\n'; continue }
      const from = Math.max(0, start - atom.start)
      const to = Math.min(atom.node.data.length, end - atom.start)
      out += atom.node.data.slice(from, to)
    }
    return out
  }

  function scheduleRecalc() {
    /* 同一输入位置 60ms 防抖: 还在节流窗口内的输入合并重算 */
    if (recalcTimer) return
    recalcTimer = setTimeout(() => {
      recalcTimer = 0
      recalcNow()
    }, RECALC_DEBOUNCE_MS)
  }

  function recalcSoon() {
    if (recalcTimer) { clearTimeout(recalcTimer); recalcTimer = 0 }
    recalcNow()
  }

  function scheduleRescan() {
    if (rescanTimer) return
    rescanTimer = setTimeout(() => {
      rescanTimer = 0
      rescanNow()
    }, RESCAN_THROTTLE_MS)
  }

  function rescanNow() {
    if (destroyed) return
    const found = findEditor()
    if (found === ed) return
    if (found === null) { detach(); return }
    attach(found)
  }

  /* ---- attaching / detaching the composer ---- */

  function attach(nextEd) {
    detach()
    ed = nextEd
    blurred = true
    createGhost()
    edHandlers = {
      input: onEdInput,
      keydown: onEdKeydown,
      keyup: onEdKeyup,
      click: onEdClick,
      compositionstart: onCompositionStart,
      compositionend: onCompositionEnd,
      blur: onEdBlur,
      focus: onEdFocus,
    }
    ed.addEventListener('input', edHandlers.input, false)
    ed.addEventListener('keydown', edHandlers.keydown, true) /* capture */
    ed.addEventListener('keyup', edHandlers.keyup, false)
    ed.addEventListener('click', edHandlers.click, false)
    ed.addEventListener('compositionstart', edHandlers.compositionstart, false)
    ed.addEventListener('compositionend', edHandlers.compositionend, false)
    ed.addEventListener('blur', edHandlers.blur, false)
    ed.addEventListener('focus', edHandlers.focus, false)
    if (resizeObserver !== null) {
      try { resizeObserver.observe(ed) } catch (error) { void error }
    }
    recalcSoon()
  }

  function detach() {
    if (ed !== null && edHandlers !== null) {
      const current = ed
      const handlers = edHandlers
      try { current.removeEventListener('input', handlers.input, false) } catch (e) { void e }
      try { current.removeEventListener('keydown', handlers.keydown, true) } catch (e) { void e }
      try { current.removeEventListener('keyup', handlers.keyup, false) } catch (e) { void e }
      try { current.removeEventListener('click', handlers.click, false) } catch (e) { void e }
      try { current.removeEventListener('compositionstart', handlers.compositionstart, false) } catch (e) { void e }
      try { current.removeEventListener('compositionend', handlers.compositionend, false) } catch (e) { void e }
      try { current.removeEventListener('blur', handlers.blur, false) } catch (e) { void e }
      try { current.removeEventListener('focus', handlers.focus, false) } catch (e) { void e }
    }
    setGhostActive(false) /* 先恢复 placeholder, 再断开 editor(此时 ed 仍可定位卡片) */
    edHandlers = null
    if (resizeObserver !== null) {
      try { resizeObserver.disconnect() } catch (e) { void e }
    }
    ed = null
    cancelPredict()
    llmCand = null
    clearTurnSuggestions()
    refs.suggestManual = null
    refs.dumpState = null
    if (ghostEl !== null && ghostEl.parentNode !== null) ghostEl.parentNode.removeChild(ghostEl)
    ghostEl = null
    round = null
    lastCands = []
    lastCaretOffset = -1
    lastCaretRange = null
  }

  /* ---- per-editor event handlers ---- */

  function onEdInput() {
    if (inAccept) return /* 我们自己的 insertText 不清轮次 */
    if (newlinePending === true) {
      newlinePending = false
      clearTurnSuggestions()
      reanchorAfterNewline()
      return
    }
    /* 只有真实内容才取消回合建议: 空格/换行/零宽字符仍视作空,
       否则"按两个空格"就会把暖色建议顶掉, 换成蓝色预测。 */
    if (isEffectivelyEmpty(editorFullText()) === false) clearTurnSuggestions()
    round = null
    llmCand = null
    suppressEscape = false
    cancelPredict() /* 用户继续打字, 在途预测作废, 稍后按新前缀重发 */
    scheduleRecalc()
  }

  function onEdKeyup(ev) {
    if (ev !== undefined && ev !== null && typeof ev.key === 'string' && (ev.key === 'Escape' || ev.key === 'Shift' || ev.key === 'Meta' || ev.key === 'Control' || ev.key === 'Alt')) return
    recalcSoon()
  }

  function onEdClick() {
    recalcSoon()
  }

  function onCompositionStart() {
    composing = true   /* IME 组合开始：隐藏虚影 */
    hideNow()
  }

  function onCompositionEnd() {
    composing = false
    recalcSoon()
  }

  function onEdBlur() {
    blurred = true
    round = null
    llmCand = null
    cancelPredict()
    recalcSoon() /* 空输入时仍要展示回合建议, 非空才隐藏 */
  }

  function onEdFocus() {
    blurred = false
    recalcSoon()
  }

  /* ---- keyboard: TAB accept / next / cycle, ESC, ArrowRight ---- */

  function startsCjk(text) {
    if (text === '') return false
    const code = text.charCodeAt(0)
    return (code >= 0x3000 && code <= 0x303f) /* CJK punctuation */
      || (code >= 0x3400 && code <= 0x4dbf)
      || (code >= 0x4e00 && code <= 0x9fff)
      || (code >= 0xff00 && code <= 0xffef)   /* fullwidth forms */
  }

  /* React/富文本兼容的插入路径: 选中 [start,end) 再 insertText 替换。 */
  function insertReplacing(model, start, end, text) {
    try {
      const range = start === end ? rangeAtOffset(ed, model, start) : rangeFromSpan(ed, model, start, end)
      if (range === null) return false
      ed.focus()
      const sel = window.getSelection()
      sel.removeAllRanges()
      sel.addRange(range)
      inAccept = true
      let ok = false
      try { ok = document.execCommand('insertText', false, text) } finally {
        setTimeout(() => { inAccept = false }, 0)
      }
      return ok
    } catch (error) {
      inAccept = false
      void error
      return false
    }
  }

  function rangeFromSpan(editor, model, start, end) {
    const startRange = rangeAtOffset(editor, model, start)
    const endRange = rangeAtOffset(editor, model, end)
    const range = document.createRange()
    range.setStart(startRange.startContainer, startRange.startOffset)
    range.setEnd(endRange.startContainer, endRange.startOffset)
    return range
  }

  function acceptAt(model, list, index, startOffset, endOffset, prior) {
    const cand = list[index]
    if (cand === undefined) return false
    const insert = String(cand.insert)
    /* 防重复: 光标前文已经以这段内容结尾(典型: 连续 Tab 把同一段插了多次) */
    const headTrimmed = insert.replace(/\s+$/, '')
    if (headTrimmed !== '') {
      const beforeText = modelTextSlice(model, 0, startOffset)
      const tail = beforeText.replace(/\s+$/, '')
      if (tail.endsWith(headTrimmed) === true) return false
    }
    const space = startsCjk(insert) ? '' : ' '   /* 中文候选后不加空格, ASCII 词候选后加一个空格 */
    const replacement = insert + space
    const ok = insertReplacing(model, startOffset, endOffset, replacement)
    if (!ok) return false
    /* 接受即信号: 飞轮重排的燃料。完整候选文本 = 已输入 token + insert */
    const tokenPart = endOffset > startOffset ? modelTextSlice(model, startOffset, endOffset) : ''
    markAccepted(tokenPart + insert, cand.layer)
    /* round 里保存每个候选"替换整段插入区"时的完整文本(full) —— 切换候选时
       直接用它替换 [start,end]。只存 insert(相对原 token 的剩余部分)会让
       第二次 Tab 拼出错乱内容。 */
    /* 追加(在光标处插入)时区间是空的: full 只能是 insert 本身;
       只有"替换已有 token"的场景才需要把 token 拼回去。
       拼错会让第二次 Tab 把 token 再插一遍(重复文字)。 */
    const regionBase = endOffset > startOffset ? tokenPart : ''
    round = {
      list: list.map((entry) => {
        const piece = String(entry.insert)
        const gap = startsCjk(piece) ? '' : ' '
        return {
          insert: piece,
          full: regionBase + piece + gap,
          layer: entry.layer === undefined ? 'custom' : entry.layer,
        }
      }),
      index,
      start: startOffset,
      end: startOffset + replacement.length,
      inserted: replacement,
    }
    void prior
    suppressEscape = false
    recalcSoon()
    /* 接受后继续预测下一段: 与整句链式续写一致, 让虚影不断档 */
    try {
      const nextModel = buildTextModel(ed)
      const nextPrefix = modelTextSlice(nextModel, 0, round.end)
      schedulePredict(nextPrefix, round.end, 250)
    } catch (error) {
      void error
    }
    return true
  }

  function roundIntactNow(model) {
    if (round === null) return false
    try {
      const at = lastCaretOffset
      if (at !== round.end) return false
      return modelTextSlice(model, round.start, round.end) === round.inserted
    } catch (error) {
      void error
      return false
    }
  }

  /* 用完整文本替换当前轮次区间, 并把轮次推进到下一条 */
  function replaceRoundWith(model, text, nextIndex) {
    if (round === null) return false
    const start = round.start
    const end = round.end
    const list = round.list
    const ok = insertReplacing(model, start, end, text)
    if (!ok) { round = null; return false }
    round = { list, index: nextIndex, start, end: start + text.length, inserted: text }
    const entry = list[nextIndex]
    if (entry !== undefined) markAccepted(String(entry.insert), entry.layer === undefined ? 'custom' : entry.layer)
    recalcSoon()
    return true
  }

  /**
   * One TAB step over the round state:
   *   round intact  -> 用下一条的完整文本替换当前插入区(循环)
   *   否则            -> 用当前光标处的候选开始新一轮
   */
  function applyTabCycle() {
    if (ed === null) { round = null; return }
    const model = buildTextModel(ed)
    const intact = roundIntactNow(model)
    if (intact && round !== null && round.list.length > 0) {
      const next = (round.index + 1) % round.list.length
      const entry = round.list[next]
      if (entry === undefined) { round = null; return }
      const text = typeof entry.full === 'string' && entry.full !== '' ? entry.full : String(entry.insert)
      replaceRoundWith(model, text, next)
      return
    }
    recalcSoon()
    if (lastCands.length === 0) { round = null; return }
    if (lastCaretOffset < 0) return
    const fresh = buildTextModel(ed)
    acceptAt(fresh, lastCands, 0, lastCaretOffset, lastCaretOffset, null)
  }

  function onEdKeydown(ev) {
    if (ed === null) return
    if (typeof ev.key !== 'string') return
    if (ev.isComposing === true || editorComposing()) return
    /* Enter / Shift+Enter 都可能是换行(不同版本绑定不同): 一律打标记。
       若它是"发送", 文本会被清空, 重锚定同样安全。 */
    if (ev.key === 'Enter') newlinePending = true
    if (keyMatches(ev, currentKeyConfig().dismiss)) {
      recalcSoon()
      if (ghostEl !== null && ghostEl.style.display !== 'none') {
        /* 回合建议有多条: Esc = 换下一条 */
        if (turnGhostAt >= 0 && cycleTurnSuggestion()) { ev.preventDefault(); return }
        /* 模型候选有多个: Esc = 换下一个; 最后一个之后才隐藏 */
        if (cycleLlmCandidate()) { ev.preventDefault(); return }
        suppressEscape = true
        round = null
        llmCand = null
        hideNow()
        ev.preventDefault()  /* 虚影可见时 Escape 只消虚影, 不冒泡给宿主 */
      }
      return
    }
    if (keyMatches(ev, currentKeyConfig().accept)) {
      recalcNow() /* 同步刷新候选状态 */
      const model = buildTextModel(ed)
      /* 决策顺序 = 屏幕上正在显示什么。之前先判"轮次存续", 导致接受后
         新出现的预测被跳过、Tab 落到宿主默认处理(焦点被切走)。 */
      const turnTextTab = turnGhostAt >= 0 ? currentTurnText() : null
      const visibleLlmTab = llmCand !== null && llmCand.at === lastCaretOffset ? currentLlmText() : null
      console.debug('[dsh-ghost-completion] tab', JSON.stringify({
        caret: lastCaretOffset,
        turn: turnTextTab === null ? null : turnTextTab.slice(0, 20),
        llm: visibleLlmTab === null ? null : visibleLlmTab.slice(0, 20),
        local: lastCands.length,
        round: round === null ? null : { index: round.index, len: round.list.length, end: round.end },
      }))
      if (turnTextTab !== null) {
        ev.preventDefault()
        ev.stopPropagation()
        acceptTurnSuggestion(model)
        return
      }
      if (visibleLlmTab !== null) {
        ev.preventDefault()
        ev.stopPropagation()
        acceptLlmCand(model)
        return
      }
      /* 先处理"轮次切换": 接受后继续 Tab 应该替换成下一条, 而不是再追加一次 */
      if (roundIntactNow(model) && round !== null && round.list.length >= 2) {
        ev.preventDefault()
        ev.stopPropagation()
        applyTabCycle()
        return
      }
      if (lastCands.length > 0 && lastCaretOffset >= 0) {
        ev.preventDefault()
        ev.stopPropagation()
        acceptAt(model, lastCands, 0, lastCaretOffset, lastCaretOffset, null)
        return
      }
      return /* 屏幕上没有任何可接受内容: Tab 放行给宿主 */
    }
    if (ev.key === 'ArrowRight') {
      if (ev.shiftKey || ev.ctrlKey || ev.metaKey || ev.altKey) return
      if (lastCaretOffset !== lastTotal || lastTotal <= 0) return
      if (lastCands.length === 0 && (llmCand === null || llmCand.at !== lastCaretOffset)) return
      ev.preventDefault()
      /* caret 在文本末尾且有候选: 接受当前候选 */
      const model = buildTextModel(ed)
      if (lastCaretOffset >= 0) {
        const prior = roundIntactNow(model) ? round : null
        const visibleLlm = llmCand !== null && llmCand.at === lastCaretOffset ? currentLlmText() : null
        const llmReady = visibleLlm !== null
        const llmLonger = llmReady /* 统一档: 模型结果优先 */
        if (lastCands.length !== 0 && !llmLonger) acceptAt(model, lastCands, 0, lastCaretOffset, lastCaretOffset, prior)
        else if (llmReady) acceptLlmCand(model)
      }
      return
    }
    /* 其它键放行 */
  }

  /* ---- learning: Enter (doc keydown capture, pre-clear) + send-button mousedown ---- */

  function editorFullText() {
    try {
      if (ed === null) return ''
      const nodes = collectTextNodes(ed)
      let out = ''
      for (const node of nodes) out += node.data
      return out
    } catch (error) {
      void error
      return ''
    }
  }

  function onDocumentKeydownCapture(ev) {
    if (destroyed || ed === null) return
    if (ev.key !== 'Enter' || ev.shiftKey || ev.ctrlKey || ev.metaKey || ev.altKey) return
    if (ev.isComposing === true || editorComposing()) return
    if (ev.target !== ed) return
    /* Enter 场景在 keydown 同步读 —— 清空竞态之前 */
    learnFromText(editorFullText())
    round = null
  }

  function onDocumentMousedownCapture(ev) {
    if (destroyed || ed === null) return
    let target = ev.target
    if (target === null || typeof target !== 'object') return
    if (typeof target.closest !== 'function') return
    try {
      const card = target.closest('[data-composer-card]')
      if (card === null || ed.closest('[data-composer-card]') !== card) return
      const sendHit = target.closest('button[type="submit"], [aria-label*="发送"], [aria-label*="send" i]')
      if (sendHit === null || !card.contains(sendHit)) return
    } catch (error) { void error; return }
    /* click/mousedown 场景在捕获阶段读 —— 清空竞态之前 */
    learnFromText(editorFullText())
    round = null
  }

  function onDocumentSelectionChange() {
    if (destroyed || ed === null) return
    let active = null
    try { active = document.activeElement } catch (error) { void error }
    if (active !== ed) return
    scheduleRecalc()
  }

  function onDocumentScrollCapture() {
    if (destroyed || ed === null) return
    scheduleRecalc() /* fixed 定位: 视口坐标随滚动重算 */
  }

  function onWindowResize() {
    if (destroyed) return
    scheduleRecalc()
  }

  /* ---- 回合结束后的三条建议(虚影呈现, 不用 chip) ---- */

  function currentTurnText() {
    if (!Array.isArray(turnSuggestions) || turnSuggestions.length === 0) return null
    const index = Math.min(Math.max(turnSuggestIndex, 0), turnSuggestions.length - 1)
    const text = turnSuggestions[index]
    return typeof text === 'string' && text.trim() !== '' ? text : null
  }

  function clearTurnSuggestions() {
    turnSuggestions = []
    turnSuggestIndex = 0
    turnGhostAt = -1
  }

  function acceptTurnSuggestion(model) {
    const text = currentTurnText()
    if (text === null || turnGhostAt < 0) return false
    const at = turnGhostAt
    if (insertRepeated(model, at, text, 'turn') === true) {
      clearTurnSuggestions()
      hideNow()
      return true
    }
    const ok = insertReplacing(model, at, at, text)
    if (!ok) return false
    /* 接受后仍可 Tab 切换到下一条: 用 round 承载整组建议 */
    round = {
      list: turnSuggestions.map((item) => ({ insert: item })),
      index: Math.min(Math.max(turnSuggestIndex, 0), turnSuggestions.length - 1),
      start: at,
      end: at + text.length,
      inserted: text,
    }
    markAccepted(text, 'suggest')
    clearTurnSuggestions()
    suppressEscape = false
    recalcSoon()
    return true
  }

  function cycleTurnSuggestion() {
    if (!Array.isArray(turnSuggestions) || turnSuggestions.length < 2) return false
    turnSuggestIndex = (turnSuggestIndex + 1) % turnSuggestions.length
    recalcSoon()
    return true
  }

  function scheduleSuggest() {
    if (suggestTimer) { clearTimeout(suggestTimer); suggestTimer = 0 }
    suggestTimer = setTimeout(() => {
      suggestTimer = 0
      fireSuggest()
    }, 800)
  }

  function fireSuggest() {
    if (layerOn('suggest') !== true) return
    if (destroyed || ed === null) return
    if (!readModelEnabled()) return
    if (conversationRunning()) return
    const transcript = harvestTranscript()
    if (transcript.length < 2) return
    const key = transcript.map((item) => item.text.length).join(',')
    if (key === lastSuggestKey) return
    lastSuggestKey = key
    suggestDiag.lastRequestAt = Date.now()
    const seq = ++suggestSeq
    console.debug('[dsh-ghost-completion] suggest request', JSON.stringify({ transcript: transcript.length }))
    try {
      fetch(API_BASE + '/suggest', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          context: {
            transcript,
            sessionId: currentSessionId(),
            route: routeForRequest(),
            fallback: readFallbackEnabled() ? 'same-provider' : 'none',
          },
        }),
      }).then((resp) => {
        if (!resp.ok) throw new Error('HTTP ' + resp.status)
        return resp.json()
      }).then((body) => {
        if (seq !== suggestSeq || destroyed) return
        if (body === null || typeof body !== 'object' || body.ok !== true) return
        const data = body.data !== null && typeof body.data === 'object' ? body.data : {}
        const list = Array.isArray(data.suggestions)
          ? data.suggestions.filter((item) => typeof item === 'string' && item.trim() !== '')
          : []
        suggestDiag.lastOk = true
        suggestDiag.lastCount = list.length
        suggestDiag.lastError = ''
        console.debug('[dsh-ghost-completion] suggest ok', JSON.stringify({ count: list.length }))
        if (list.length === 0) { clearTurnSuggestions(); return }
        turnSuggestions = list.slice(0, 3)
        turnSuggestIndex = 0
        recalcSoon() /* 直接以虚影显示, 不做 chip */
      }).catch((error) => {
        suggestDiag.lastOk = false
        suggestDiag.lastError = error instanceof Error ? error.message : String(error)
        console.debug('[dsh-ghost-completion] suggest failed', suggestDiag.lastError)
      })
    } catch (error) {
      void error
    }
  }
  refs.suggestManual = () => {
    lastSuggestKey = ''
    fireSuggest()
  }
  refs.dumpState = dumpState


  /* ---- wiring ---- */

  function arm() {
    document.addEventListener('keydown', onDocumentKeydownCapture, true)
    document.addEventListener('mousedown', onDocumentMousedownCapture, true)
    document.addEventListener('selectionchange', onDocumentSelectionChange, false)
    document.addEventListener('scroll', onDocumentScrollCapture, true)
    window.addEventListener('resize', onWindowResize, false)
    window.addEventListener(NS + ':dicts', onWindowDicts, false)

    try {
      mutationObserver = new MutationObserver(() => { scheduleRescan() })
      mutationObserver.observe(document.documentElement, { childList: true, subtree: true })
    } catch (error) {
      mutationObserver = null
    }
    try {
      if (typeof ResizeObserver === 'function') {
        resizeObserver = new ResizeObserver(() => {
          if (destroyed) return
          scheduleRecalc()
        })
      }
    } catch (error) {
      resizeObserver = null
    }

    rescanNow()
    /* 回合结束检测: 不看宿主的 running 属性(不同版本落点不同),
       而是看对话内容的签名是否连续两个周期稳定 —— 流式输出时会一直变,
       停下来就稳定, 此时触发一次建议。 */
    let lastSig = ''
    let stableSig = ''
    suggestWatch = setInterval(() => {
      if (destroyed) return
      const running = conversationRunning()
      const transcript = harvestTranscript()
      if (transcript.length === 0) return
      const tail = transcript[transcript.length - 1]
      const sig = String(transcript.length) + ':' + String(tail.text.length)
      if (running) { lastSig = sig; stableSig = ''; return }
      if (sig !== lastSig) { lastSig = sig; return }
      if (sig !== stableSig) {
        stableSig = sig
        suggestDiag.lastTrigger = sig
        scheduleSuggest()
      }
    }, 1200)
  }

  function disarm() {
    destroyed = true
    cancelPredict()
    document.removeEventListener('keydown', onDocumentKeydownCapture, true)
    document.removeEventListener('mousedown', onDocumentMousedownCapture, true)
    document.removeEventListener('selectionchange', onDocumentSelectionChange, false)
    document.removeEventListener('scroll', onDocumentScrollCapture, true)
    window.removeEventListener('resize', onWindowResize, false)
    window.removeEventListener(NS + ':dicts', onWindowDicts, false)
    if (mutationObserver !== null) { try { mutationObserver.disconnect() } catch (e) { void e } mutationObserver = null }
    if (recalcTimer) { clearTimeout(recalcTimer); recalcTimer = 0 }
    if (rescanTimer) { clearTimeout(rescanTimer); rescanTimer = 0 }
    if (suggestTimer) { clearTimeout(suggestTimer); suggestTimer = 0 }
    if (suggestWatch) { clearInterval(suggestWatch); suggestWatch = 0 }
    /* pending 节流写入立刻落地, 学习与飞轮数据不丢 */
    flushStores()
  }

  arm()
  return () => {
    disarm()
    detach()
  }
}

  return { GhostLayer }
})
