GC.define("context", function (require) {
  'use strict'
  const config = require('config')
  const { loadRouteConfig } = config
/* 从对话区摘真实上下文: [data-chat-flow] 下每行带 data-chat-flow-kind=
   user-message|assistant-message。宽容匹配(包含 user/assistant 即可),
   这是让预测真正"看见"上一轮结果的关键。 */
function harvestTranscriptFrom(doc) {
  try {
    if (doc === undefined || doc === null || typeof doc.querySelector !== 'function') return []
    const flow = doc.querySelector('[data-chat-flow]') || doc
    if (flow === null || flow === undefined) return []
    const rows = flow.querySelectorAll('[data-chat-flow-kind]')
    const out = []
    const start = Math.max(0, rows.length - 16)
    for (let i = start; i < rows.length; i++) {
      const row = rows[i]
      const kindRaw = String(row.getAttribute('data-chat-flow-kind') || '').toLowerCase()
      let kind = ''
      if (kindRaw.indexOf('user') !== -1 || kindRaw.indexOf('human') !== -1) kind = 'user'
      else if (kindRaw.indexOf('assistant') !== -1) kind = 'assistant'
      if (kind === '') continue
      const raw = typeof row.innerText === 'string' && row.innerText !== '' ? row.innerText : (row.textContent || '')
      const text = raw.replace(/\s+/g, ' ').trim()
      if (text === '') continue
      out.push({ kind, text: text.slice(0, 400) })
    }
    return out.slice(-12)
  } catch (error) {
    void error
    return []
  }
}

/* 只有 provider 与 model 都选定才发 route; 否则服务端用自己的默认路由 */
function routeForRequest() {
  const route = loadRouteConfig()
  if (route.provider === '' || route.model === '') return null
  return { provider: route.provider, model: route.model }
}

/* 当前会话 id: 宿主把 session 挂在对话桥节点上(data-cm-context-bridge="session-…")。
   一次性模型调用带真实 sessionId 才能被宿主正常受理(标题生成也这么做)。 */
function currentSessionId() {
  try {
    const node = document.querySelector('[data-cm-context-bridge]')
    if (node === null || node === undefined) return ''
    const value = node.getAttribute('data-cm-context-bridge') || ''
    return typeof value === 'string' ? value : ''
  } catch (error) {
    void error
    return ''
  }
}

/* 助手是否正在生成: 对话流上挂着 data-chat-running 时不要抢跑猜下一句 */
function conversationRunning() {
  try {
    return document.querySelector('[data-chat-flow][data-chat-running]') !== null
  } catch (error) {
    void error
    return false
  }
}

  return { harvestTranscriptFrom, routeForRequest, currentSessionId, conversationRunning }
})
