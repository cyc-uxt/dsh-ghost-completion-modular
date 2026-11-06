/**
 * Single-sentence prediction tier: schedule -> route -> one attempt -> clean.
 *
 * Diagnostics (last raw output, chunk histogram, error, attempts) are kept here
 * because /health and /predict?debug=1 both read them.
 */
import { parseCandidates } from './candidates.js'
import { buildPredictUserPrompt } from './prompts.js'
import { pickRoute } from './route-picker.js'
import { recordMetric } from './metrics.js'
import { resolveLlm } from './llm.js'
import { attemptPredict } from './predict-attempt.js'
import { buildAttemptRoutes, isBadRoute, markBadRoute, routeFromContext } from './predict-route.js'
import { resetRouteCache } from './route-picker.js'
import { abortInflight, beginPredict, endPredict, resetStalePredictLock } from './predict-lock.js'
import { predictDiagnostics, recordPredictError, recordPrediction } from './predict-diagnostics.js'
import { PREDICT_TIMEOUT_MS } from './constants.js'

export async function runPredict(prefix, context) {
  resetStalePredictLock()
  /* 新输入优先: 取消在途请求再发新的。单飞锁 + 高延迟会把后续请求全部挡掉,
     导致用户越打字越拿不到结果。 */
  abortInflight()
  const llm = resolveLlm()
  if (llm === null) return { ok: false, error: { code: 'llm-unavailable', message: 'harness llm service is not available here' } }
  const controller = new AbortController()
  beginPredict(controller)
  const timer = setTimeout(() => { try { controller.abort() } catch (error) { void error } }, PREDICT_TIMEOUT_MS)
  try {
    const picked = await pickRoute(llm)
    const override = routeFromContext(context)
    /* 默认只打一个路由; 只有用户显式开启同 provider 回退才会扩展 */
    const routes = await buildAttemptRoutes(llm, picked, override, context)
    const messages = [{ role: 'user', content: [{ type: 'text', text: buildPredictUserPrompt(prefix, context) }] }]
    /* 跳过近期实测不可用的路由(绝不因此绕到别的 provider) */
    const healthyRoutes = routes.filter((route) => !isBadRoute(route))
    const attemptRoutes = healthyRoutes.length > 0 ? healthyRoutes : routes
    const attempts = []
    let text = ''
    let counts = {}
    for (const route of attemptRoutes) {
      if (controller.signal.aborted) break
      let attempt = null
      const attemptStartedAt = Date.now()
      try {
        attempt = await attemptPredict(llm, route, messages, context, controller)
      } catch (error) {
        attempts.push({ provider: route.provider, model: route.model, error: error instanceof Error ? error.message : String(error) })
        recordMetric({
          kind: 'predict',
          provider: route.provider,
          model: route.model,
          ms: Date.now() - attemptStartedAt,
          ok: false,
          inputTokens: 0,
          outputTokens: 0,
          chars: 0,
        })
        continue
      }
      attempts.push({ provider: route.provider, model: route.model, chunks: attempt.counts, textLen: attempt.text.length })
      recordMetric({
        kind: 'predict',
        provider: route.provider,
        model: route.model,
        ms: attempt.ms,
        ok: attempt.text.trim() !== '',
        inputTokens: attempt.usage === null ? 0 : Number(attempt.usage.inputTokens) || 0,
        outputTokens: attempt.usage === null ? 0 : Number(attempt.usage.outputTokens) || 0,
        chars: attempt.text.length,
      })
      counts = attempt.counts
      if (attempt.text.trim() !== '') { text = attempt.text; break }
      markBadRoute(route) /* 空返回: 记下来, 10 分钟内不优先 */
    }
    recordPrediction({ raw: text, chunkTypes: counts, attempts })
    const candidates = parseCandidates(text, prefix).slice(0, 3)
    if (candidates.length === 0) return { ok: true, data: { text: '', candidates: [] } }
    return { ok: true, data: { text: candidates[0], candidates } }
  } catch (error) {
    resetRouteCache()
    const message = error instanceof Error ? error.message : String(error)
    recordPredictError(message)
    return { ok: false, error: { code: 'predict-failed', message } }
  } finally {
    clearTimeout(timer)
    endPredict(controller)
  }
}


