/**
 * Turn-suggestion tier: after a turn settles, three user-voice "what next"
 * lines (locate / verify / change direction). Shares the prediction route
 * policy, the single-flight lock and the candidates cleaner with predict.
 */
import { buildSuggestUserPrompt, SUGGEST_SYSTEM_PROMPT } from './prompts.js'
import { parseCandidates } from './candidates.js'
import { attemptPredict } from './predict-attempt.js'
import { buildAttemptRoutes, isBadRoute, markBadRoute, routeFromContext } from './predict-route.js'
import { pickRoute } from './route-picker.js'
import { recordMetric } from './metrics.js'
import { resolveLlm } from './llm.js'
import { beginPredict, endPredict, isPredictInFlight, resetStalePredictLock } from './predict-lock.js'
import { PREDICT_TIMEOUT_MS } from './constants.js'

export async function runSuggest(context) {
  resetStalePredictLock()
  if (isPredictInFlight()) return { ok: false, error: { code: 'busy', message: 'a prediction is already in flight' } }
  const llm = resolveLlm()
  if (llm === null) return { ok: false, error: { code: 'llm-unavailable', message: 'harness llm service is not available here' } }
  const controller = new AbortController()
  beginPredict(controller)
  const timer = setTimeout(() => { try { controller.abort() } catch (error) { void error } }, PREDICT_TIMEOUT_MS)
  try {
    const picked = await pickRoute(llm)
    const override = routeFromContext(context)
    const routes = await buildAttemptRoutes(llm, picked, override, context)
    const healthy = routes.filter((route) => !isBadRoute(route))
    const attemptRoutes = healthy.length > 0 ? healthy : routes
    const messages = [{ role: 'user', content: [{ type: 'text', text: buildSuggestUserPrompt(context) }] }]
    let text = ''
    for (const route of attemptRoutes) {
      if (controller.signal.aborted) break
      let attempt = null
      const attemptStartedAt = Date.now()
      try {
        attempt = await attemptPredict(llm, route, messages, context, controller, SUGGEST_SYSTEM_PROMPT)
      } catch (error) {
        recordMetric({ kind: 'suggest', provider: route.provider, model: route.model, ms: Date.now() - attemptStartedAt, ok: false, inputTokens: 0, outputTokens: 0, chars: 0 })
        void error
        continue
      }
      if (attempt.text.trim() !== '') { text = attempt.text; break }
      markBadRoute(route)
    }
    const suggestions = parseCandidates(text, '').slice(0, 3)
    return { ok: true, data: { suggestions } }
  } catch (error) {
    return { ok: false, error: { code: 'suggest-failed', message: error instanceof Error ? error.message : String(error) } }
  } finally {
    clearTimeout(timer)
    endPredict(controller)
  }
}
