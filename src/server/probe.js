/**
 * Diagnostic probe: hit the same model through several request shapes and
 * report the chunk sequence each one yields, so "which invocation actually
 * produces text-delta" is settled in one restart.
 */
import { randomUUID } from 'node:crypto'
import { resolveLlm } from './llm.js'
import { pickRoute, currentRoute } from './route-picker.js'
import { routeFromContext } from './predict-route.js'
import { isPredictInFlight } from './predict-lock.js'

/* 诊断用: 用不同的请求形态打同一个模型, 报告每种形态收到的 chunk 序列。
   目的: 一次重启就能确定"哪种调用方式能拿到 text-delta"。 */
async function runProbeOnce(llm, variant, prompt, probeSessionId, routeOverride) {
  const picked = await pickRoute(llm)
  const useOverride = routeOverride !== null && routeOverride !== undefined && typeof routeOverride === 'object'
  const model = useOverride && typeof routeOverride.model === 'string' && routeOverride.model !== '' ? routeOverride.model : picked.model
  const provider = useOverride && typeof routeOverride.provider === 'string' && routeOverride.provider !== '' ? routeOverride.provider : picked.provider
  const controller = new AbortController()
  const timer = setTimeout(() => { try { controller.abort() } catch (error) { void error } }, 20_000)
  try {
    const messages = [{ role: 'user', content: [{ type: 'text', text: prompt }] }]
    let stream = null
    let configKeys = null
    if (variant === 'plain') {
      stream = llm.stream({ provider, model, messages, signal: controller.signal })
    } else if (variant === 'plain-harness-msg') {
      const harnessMessages = [{ id: randomUUID(), role: 'user', content: [{ type: 'text', text: prompt }], source: { kind: 'ghost-completion' } }]
      stream = llm.stream({ provider, model, messages: harnessMessages, signal: controller.signal })
    } else if (variant === 'stream-system') {
      stream = llm.stream({ provider, model, messages, system: '你是一个简洁的助手。', signal: controller.signal })
    } else if (variant === 'stream-max') {
      stream = llm.stream({ provider, model, messages, maxTokens: 200, signal: controller.signal })
    } else {
      const prepared = await llm.prepareCall({ provider, model, maxTokens: 200 }, controller.signal, (controls) => controls)
      configKeys = prepared.config === null || prepared.config === undefined ? null : Object.keys(prepared.config)
      const options = Object.assign({}, prepared.config, { messages, signal: controller.signal })
      if (variant === 'prepare-system') options.system = '你是一个简洁的助手。'
      if (variant === 'prepare-session' || variant === 'prepare-session-real') {
        options.system = '你是一个简洁的助手。'
        options.sessionId = variant === 'prepare-session-real' ? (typeof probeSessionId === 'string' && probeSessionId !== '' ? probeSessionId : 'ghost-probe') : 'ghost-probe'
        options.purpose = 'ghost-completion'
      }
      stream = prepared.stream(options)
    }
    const chunks = []
    let text = ''
    let finishDetail = null
    for await (const chunk of stream) {
      if (chunk === null || typeof chunk !== 'object') { chunks.push('non-object'); continue }
      const type = String(chunk.type || 'unknown')
      if (type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text
      if (type === 'finish' || type === 'error') {
        finishDetail = JSON.stringify(chunk).slice(0, 600)
        chunks.push(type + ':' + finishDetail)
      } else {
        chunks.push(type)
      }
      if (chunks.length >= 30) break
    }
    return { variant, model, text: text.slice(0, 300), chunkCount: chunks.length, chunks, configKeys, finishDetail }
  } catch (error) {
    return { variant, error: error instanceof Error ? error.message : String(error) }
  } finally {
    clearTimeout(timer)
  }
}

export async function runProbe(variant, prompt, sessionId, bodyRoute) {
  const llm = resolveLlm()
  if (llm === null) return { ok: false, error: { code: 'llm-unavailable', message: 'llm service not bound' } }
  const all = ['plain', 'plain-harness-msg', 'stream-system', 'stream-max', 'prepare-system', 'prepare-session', 'prepare-session-real']
  const wanted = variant === 'all' ? all : all.filter((item) => item === variant)
  const results = []
  for (const item of wanted) {
    if (isPredictInFlight()) return { ok: false, error: { code: 'busy', message: 'predict in flight, retry' } }
    results.push(await runProbeOnce(llm, item, prompt, sessionId, routeFromContext({ route: bodyRoute })))
  }
  return { ok: true, data: { model: currentRoute(), results } }
}
