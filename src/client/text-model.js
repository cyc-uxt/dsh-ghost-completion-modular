GC.define("text-model", function (require) {
  'use strict'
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

  return { isPlaceholderNode, collectTextNodes, buildTextModel, caretCharOffset, rangeAtOffset, modelTextSlice }
})
