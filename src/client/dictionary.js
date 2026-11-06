GC.define("dictionary", function (require) {
  'use strict'
  const { API_BASE, LS_CUSTOM, NS } = require('constants')
  const { normalizeText, buildIndex, directionCandidates, detectDirection } = require('engine')
  const { acceptedStore } = require('stores')
  const { sessionTokens, sessionSendCount, learnedStore } = require('stores')
  const { messageOf, markIndexDirty, takeIndexDirty, dispatchDictsChanged } = require('runtime')
let builtinDicts = { version: 1, nouns: [], constraints: [], commands: [] }
let indexCache = null

let dirEntryCache = null
let dirEntryCacheKey = -1
let dirInfoCache = null

/* ---- 外部导入词库(用户自己的提示词文件) ----
   支持 .txt/.md(每行一条)、.csv(取首列)、.json(字符串数组 / {nouns,constraints,commands} / ghost-pack)。
   导入后存 localStorage, 作为 weight 1 的候选源(与指令层同级), 立刻参与补全。 */

let customEntries = loadCustomEntries()

function loadCustomEntries() {
  try {
    const raw = localStorage.getItem(LS_CUSTOM)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (parsed === null || typeof parsed !== 'object') return []
    const list = Array.isArray(parsed.entries) ? parsed.entries : []
    const out = []
    const seen = new Set()
    for (const item of list) {
      if (item === null || typeof item !== 'object') continue
      const text = typeof item.text === 'string' ? item.text.trim() : ''
      if (text === '') continue
      const key = normalizeText(text)
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ text, layer: typeof item.layer === 'string' ? item.layer : 'custom', source: typeof item.source === 'string' ? item.source : 'import' })
    }
    return out
  } catch (error) {
    void error
    return []
  }
}

function saveCustomEntries(entries) {
  customEntries = entries
  try { localStorage.setItem(LS_CUSTOM, JSON.stringify({ version: 1, entries })) } catch (error) { void error }
  markIndexDirty()
}

/* 解析导入文件内容 -> 词条数组 */
function parseImportText(raw, fileName) {
  const out = []
  const seen = new Set()
  const push = (text, layer) => {
    if (typeof text !== 'string') return
    const value = text.trim().replace(/^[-*•]\s*/, '')
    if (value === '' || value.length > 120) return
    const key = normalizeText(value)
    if (seen.has(key)) return
    seen.add(key)
    out.push({ text: value, layer: typeof layer === 'string' && layer !== '' ? layer : 'custom', source: 'import:' + String(fileName || 'file').slice(0, 40) })
  }
  const trimmed = String(raw === undefined || raw === null ? '' : raw).trim()
  if (trimmed === '') return out
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed)
      if (Array.isArray(parsed)) {
        for (const item of parsed) push(typeof item === 'string' ? item : (item !== null && typeof item === 'object' && typeof item.text === 'string' ? item.text : ''))
        if (out.length > 0) return out
      } else if (parsed !== null && typeof parsed === 'object') {
        const dicts = parsed.dicts !== null && typeof parsed.dicts === 'object' ? parsed.dicts : parsed
        for (const layer of ['nouns', 'constraints', 'commands']) {
          if (Array.isArray(dicts[layer])) {
            for (const item of dicts[layer]) push(typeof item === 'string' ? item : (item !== null && typeof item === 'object' && typeof item.text === 'string' ? item.text : ''), layer)
          }
        }
        if (Array.isArray(parsed.entries)) {
          for (const item of parsed.entries) push(typeof item === 'string' ? item : (item !== null && typeof item === 'object' && typeof item.text === 'string' ? item.text : ''))
        }
        if (out.length > 0) return out
      }
    } catch (error) {
      void error /* 不是合法 JSON: 退化成逐行模式 */
    }
  }
  for (const line of trimmed.split(/\r?\n/)) {
    const text = line.trim()
    if (text === '' || text.startsWith('#') || text.startsWith('//')) continue
    push(text.split(',')[0])
  }
  return out
}

/* 导入词条 -> 补全候选(weight 1 = 与指令层同级, 排在约束/名词之前) */
function customCandidates() {
  if (!Array.isArray(customEntries) || customEntries.length === 0) return []
  return customEntries.map((entry) => ({ text: entry.text, layer: entry.layer || 'custom', weight: 1 }))
}

function sessionDirectionEntries() {
  if (dirEntryCacheKey === sessionSendCount && dirEntryCache !== null) return dirEntryCache
  const dirs = builtinDicts !== null && typeof builtinDicts === 'object' ? builtinDicts.directions : null
  dirEntryCache = directionCandidates(dirs, sessionTokens, sessionSendCount)
  const direction = dirs !== null && dirs !== undefined ? detectDirection(dirs, sessionTokens) : null
  dirInfoCache = direction === null ? null : {
    name: direction.name,
    stageHint: direction.nextStage !== null && direction.nextStage !== undefined && Array.isArray(direction.nextStage.suggest)
      ? direction.nextStage.suggest.join('；')
      : '',
  }
  dirEntryCacheKey = sessionSendCount
  return dirEntryCache
}

/** The parsed builtin dictionary (live: replaced when the fetch lands). */
function getBuiltinDicts() {
  return builtinDicts
}

/** Imported wordlist entries as a live array. */
function getCustomEntries() {
  return customEntries
}

/** Direction-layer hint for the model prompt (null until a domain is detected). */
function getDirectionInfo() {
  return dirInfoCache
}

function getIndex() {
  if (takeIndexDirty()) {
    indexCache = buildIndex(builtinDicts, learnedStore)
  }
  return indexCache
}

/* ---- builtin dictionary fetch (same-origin, best effort) ---- */

let dictsFetchStarted = false
function fetchDicts() {
  if (dictsFetchStarted) return
  dictsFetchStarted = true
  try {
    fetch(API_BASE + '/dicts').then((resp) => {
      if (!resp.ok) throw new Error('HTTP ' + resp.status)
      return resp.json()
    }).then((body) => {
      if (body === null || typeof body !== 'object' || body.ok !== true) throw new Error('bad payload envelope')
      const data = body.data
      if (data === null || typeof data !== 'object' || Array.isArray(data)) throw new Error('bad data field')
      builtinDicts = {
        version: typeof data.version === 'number' ? data.version : 1,
        nouns: Array.isArray(data.nouns) ? data.nouns : [],
        constraints: Array.isArray(data.constraints) ? data.constraints : [],
        commands: Array.isArray(data.commands) ? data.commands : [],
      }
      if (data.directions !== undefined && data.directions !== null && typeof data.directions === 'object') builtinDicts.directions = data.directions
      /* 社区包热度: 只初始化本地没有的条目, 本人的接受记录优先 */
      const popularity = data.popularity !== undefined && data.popularity !== null && typeof data.popularity === 'object' && !Array.isArray(data.popularity) ? data.popularity : null
      if (popularity !== null) {
        for (const entry of Object.entries(popularity)) {
          const norm = normalizeText(entry[0])
          if (norm === '' || acceptedStore[norm] !== undefined) continue
          const stat = entry[1]
          if (stat === null || typeof stat !== 'object') continue
          acceptedStore[norm] = { shown: Number(stat.shown) || 0, accepted: Number(stat.accepted) || 0, layer: 'pack', last: 0 }
        }
        markIndexDirty()
      }
      window.dispatchEvent(new Event(NS + ':dicts'))
    }).catch((error) => {
      console.warn('[dsh-ghost-completion] builtin dictionary fetch failed, falling back to an empty one: ' + messageOf(error))
      window.dispatchEvent(new Event(NS + ':dicts'))
    })
  } catch (error) {
    console.warn('[dsh-ghost-completion] builtin dictionary fetch failed: ' + messageOf(error))
  }
}
fetchDicts()

  return {
    getBuiltinDicts, getCustomEntries, getDirectionInfo, getIndex, fetchDicts,
    loadCustomEntries, saveCustomEntries, parseImportText, customCandidates, sessionDirectionEntries,
  }
})
