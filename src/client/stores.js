GC.define("stores", function (require) {
  'use strict'
  const { LEARNED_CAP, ACCEPTED_CAP, WRITE_THROTTLE_MS, LS_LEARNED, LS_ACCEPTED } = require('constants')
  const { normalizeText, tokenizeForLearning } = require('engine')
  const runtime = require('runtime')
/* ---- 会话级状态(仅内存, 页面刷新即清): 方向层与预测上下文的来源 ---- */
const sessionTexts = []   /* 最近发送的原文, 最多 5 条, 每条截尾 200 字符 */
const sessionTokens = new Set()
let sessionSendCount = 0

/* ---- 数据飞轮: 接受信号统计(localStorage) ----
   accepted > 0 的候选跨越层级冒泡到前排; 反复展示却从未被接受的条目
   沉底(不删除)。所有个人数据只存本机, 导出/导入是唯一外流通道。 */

let acceptedStore = loadAccepted()
let acceptedWriteTimer = 0
let lastShownKey = ''
let lastShownAt = 0

function loadAccepted() {
  try {
    const raw = localStorage.getItem(LS_ACCEPTED)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out = {}
    for (const entry of Object.entries(parsed)) {
      const stat = entry[1]
      if (stat === null || typeof stat !== 'object') continue
      out[entry[0]] = {
        shown: Number(stat.shown) || 0,
        accepted: Number(stat.accepted) || 0,
        layer: typeof stat.layer === 'string' ? stat.layer : '',
        last: Number(stat.last) || 0,
      }
    }
    return out
  } catch (error) {
    void error
    return {}
  }
}

function capAccepted(store, cap) {
  const keys = Object.keys(store)
  if (keys.length <= cap) return
  const ranked = keys.map((key) => ({ key, accepted: Number(store[key].accepted) || 0, last: Number(store[key].last) || 0 }))
  ranked.sort((a, b) => (a.accepted - b.accepted) || (a.last - b.last))
  for (let i = 0; i < ranked.length - cap; i++) delete store[ranked[i].key]
}

function saveAcceptedSoon() {
  if (acceptedWriteTimer) return
  acceptedWriteTimer = setTimeout(() => {
    acceptedWriteTimer = 0
    try { localStorage.setItem(LS_ACCEPTED, JSON.stringify(acceptedStore)) } catch (error) { void error }
  }, WRITE_THROTTLE_MS)
}

function markShown(key, layer) {
  if (typeof key !== 'string' || key.trim() === '') return
  const now = Date.now()
  if (key === lastShownKey && now - lastShownAt < 3000) return /* 同一位置重复重算不重复计数 */
  lastShownKey = key
  lastShownAt = now
  const norm = normalizeText(key)
  const stat = acceptedStore[norm]
  if (stat === undefined) {
    if (Object.keys(acceptedStore).length >= ACCEPTED_CAP) capAccepted(acceptedStore, ACCEPTED_CAP)
    acceptedStore[norm] = { shown: 1, accepted: 0, layer, last: now }
  } else {
    stat.shown += 1
    stat.last = now
  }
  runtime.markIndexDirty() /* shown≥8 沉底与接受冒泡都要重排 */
  saveAcceptedSoon()
}

function markAccepted(key, layer) {
  if (typeof key !== 'string' || key.trim() === '') return
  const norm = normalizeText(key)
  const now = Date.now()
  const stat = acceptedStore[norm]
  if (stat === undefined) {
    if (Object.keys(acceptedStore).length >= ACCEPTED_CAP) capAccepted(acceptedStore, ACCEPTED_CAP)
    acceptedStore[norm] = { shown: 1, accepted: 1, layer, last: now }
  } else {
    stat.accepted += 1
    stat.last = now
  }
  runtime.markIndexDirty()
  saveAcceptedSoon()
}

/* ---- learned store (localStorage): 上限 500 条, 按 count+时间淘汰 ---- */

let learnedStore = loadLearned()
let learnedWriteTimer = 0

function capLearned(store, cap) {
  const keys = Object.keys(store)
  if (keys.length <= cap) return
  const ranked = keys.map((key) => ({ key, count: Number(store[key].count) || 0, last: Number(store[key].last) || 0 }))
  ranked.sort((a, b) => (a.count - b.count) || (a.last - b.last))
  for (let i = 0; i < ranked.length - cap; i++) delete store[ranked[i].key]
}

function loadLearned() {
  try {
    const raw = localStorage.getItem(LS_LEARNED)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out = {}
    for (const entry of Object.entries(parsed)) {
      const text = entry[0]
      const meta = entry[1]
      if (typeof text !== 'string' || text === '' || meta === null || typeof meta !== 'object') continue
      const count = Number(meta.count)
      const last = Number(meta.last)
      if (!Number.isFinite(count) || count <= 0) continue
      out[text] = { count: Math.min(count, 1000000), last: Number.isFinite(last) ? last : 0 }
    }
    capLearned(out, LEARNED_CAP)
    return out
  } catch (error) {
    void error
    return {}
  }
}

function flushLearnedWrite() {
  if (learnedWriteTimer === 0) return
  clearTimeout(learnedWriteTimer)
  learnedWriteTimer = 0
}

function scheduleLearnedWrite() {
  /* 节流: 每 2 秒最多写一次 localStorage */
  if (learnedWriteTimer) return
  learnedWriteTimer = setTimeout(() => {
    learnedWriteTimer = 0
    try { localStorage.setItem(LS_LEARNED, JSON.stringify(learnedStore)) } catch (error) { void error }
  }, WRITE_THROTTLE_MS)
}

function learnFromText(message) {
  if (typeof message !== 'string' || message.trim() === '') return false
  const tokens = tokenizeForLearning(message)
  if (tokens.length === 0) return false
  /* 会话级捕获(仅内存): 方向层与模型预测的上下文来源 */
  sessionSendCount += 1
  sessionTexts.push(message.length > 200 ? message.slice(-200) : message)
  if (sessionTexts.length > 5) sessionTexts.shift()
  for (const token of tokens) sessionTokens.add(normalizeText(token))
  const now = Date.now()
  for (const token of tokens) {
    const meta = learnedStore[token]
    if (meta === undefined || meta === null || typeof meta !== 'object') {
      learnedStore[token] = { count: 1, last: now }
    } else {
      meta.count = (Number(meta.count) || 0) + 1
      meta.last = now
    }
  }
  capLearned(learnedStore, LEARNED_CAP)
  runtime.markIndexDirty()
  scheduleLearnedWrite()
  return true
}

/** Force both throttled writes to disk now (called when the overlay unmounts). */
function flushStores() {
  flushLearnedWrite()
  try { localStorage.setItem(LS_LEARNED, JSON.stringify(learnedStore)) } catch (error) { void error }
  if (acceptedWriteTimer) { clearTimeout(acceptedWriteTimer); acceptedWriteTimer = 0 }
  try { localStorage.setItem(LS_ACCEPTED, JSON.stringify(acceptedStore)) } catch (error) { void error }
}

  return { learnedStore, acceptedStore, loadAccepted, capAccepted, saveAcceptedSoon, markShown, markAccepted, capLearned, loadLearned, flushLearnedWrite, flushStores, scheduleLearnedWrite, learnFromText, sessionTexts, sessionTokens, sessionSendCount }
})
