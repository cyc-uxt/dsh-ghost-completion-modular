/**
 * One model call, drained with a hard budget.
 *
 * The adapter is asked for the model's LOWEST reasoning effort (prediction must
 * be fast, not thoughtful); the stream is drained with Promise.race against a
 * timer because some adapters ignore abort and would otherwise hold the
 * single-flight lock forever.
 */
import { randomUUID } from 'node:crypto'
import { PREDICT_MAX_CHARS, PREDICT_MAX_TOKENS, PREDICT_TIMEOUT_MS } from './constants.js'
import { PREDICT_SYSTEM_PROMPT } from './prompts.js'
import { recordPredictError } from './predict-diagnostics.js'

/* 客户端会把当前会话 id 随请求发来(一次性调用带上它更接近宿主原生形态) */
export function sessionIdOf(context) {
  if (context === null || context === undefined || typeof context !== 'object') return undefined
  return typeof context.sessionId === 'string' && context.sessionId !== '' ? context.sessionId : undefined
}

/* 单次尝试: 用指定 provider/model 发一次请求, 返回文本与 chunk 统计 */
export async function attemptPredict(llm, route, messages, context, controller, systemPrompt) {
  const startedAt = Date.now()
  const counts = {}
  let text = ''
  let usage = null
  let stream = null
  const systemText = typeof systemPrompt === 'string' && systemPrompt !== '' ? systemPrompt : PREDICT_SYSTEM_PROMPT
  try {
    if (typeof llm.prepareCall === 'function') {
      const prepared = await llm.prepareCall(Object.assign({}, route, { maxTokens: PREDICT_MAX_TOKENS }), controller.signal, (controls, model) => {
        /* 像宿主的标题生成一样选该模型最低推理力度: 预测要快, 不要思考过程 */
        let effort
        try {
          if (model !== null && model !== undefined && model.reasoning !== null && model.reasoning !== undefined) {
            const efforts = model.reasoning.efforts
            if (Array.isArray(efforts) && efforts.length > 0 && efforts[0] !== null && typeof efforts[0] === 'object' && typeof efforts[0].id === 'string') effort = efforts[0].id
          }
        } catch (error) { void error }
        return effort === undefined ? controls : Object.assign({}, controls, { reasoningEffort: effort })
      })
      if (prepared !== null && prepared !== undefined && typeof prepared.stream === 'function') {
        stream = prepared.stream(Object.assign({}, prepared.config, {
          messages,
          system: systemText,
          purpose: 'ghost-completion',
          sessionId: sessionIdOrFallback(context),
          signal: controller.signal,
        }))
      }
    }
  } catch (error) {
    recordPredictError(error instanceof Error ? error.message : String(error))
    stream = null
  }
  if (stream === null) {
    stream = llm.stream(Object.assign({}, route, {
      messages,
      system: systemText,
      maxTokens: PREDICT_MAX_TOKENS,
      sessionId: sessionIdOrFallback(context),
      signal: controller.signal,
    }))
  }
  /* 硬预算: 底层流即使不响应 abort 也不会把调用永久挂住 */
  const drain = (async () => {
    for await (const chunk of stream) {
      if (chunk === null || typeof chunk !== 'object') continue
      const type = typeof chunk.type === 'string' ? chunk.type : 'unknown'
      if (type === 'usage' && chunk.usage !== null && typeof chunk.usage === 'object') usage = chunk.usage
      counts[type] = (counts[type] || 0) + 1
      if (type === 'text-delta' && typeof chunk.text === 'string' && chunk.text !== '') {
        text += chunk.text
        if (text.length >= PREDICT_MAX_CHARS * 4) break
      }
    }
  })()
  let timer = null
  const budget = new Promise((resolve) => {
    timer = setTimeout(() => resolve('timeout'), PREDICT_TIMEOUT_MS)
  })
  const outcome = await Promise.race([drain.then(() => 'done'), budget])
  if (timer !== null) { clearTimeout(timer); timer = null }
  if (outcome === 'timeout') {
    try { controller.abort() } catch (error) { void error }
    recordPredictError('stream timeout')
  }
  return { text, counts, usage, ms: Date.now() - startedAt }
}

/* 设置页里选定的 provider/model 随请求发来; 先试它, 失败再回落到默认路由 */
/* opencode-go 等 provider 强制要求会话标识(x-opencode-session), 缺了直接 400。
   客户端会带真实 sessionId; 万一没带, 用进程内稳定的兜底 id 而不是空值。 */
const FALLBACK_SESSION_ID = 'ghost-completion-' + randomUUID()

export function sessionIdOrFallback(context) {
  const fromContext = sessionIdOf(context)
  return fromContext === undefined ? FALLBACK_SESSION_ID : fromContext
}
