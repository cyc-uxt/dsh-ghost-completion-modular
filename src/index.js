/**
 * dsh-ghost-completion — host half entry (plain JavaScript, no build step).
 *
 * The Node half is split by responsibility under src/server/:
 *
 *   constants.js        tuning numbers + on-disk paths
 *   dicts.js            builtin dictionary serving (+ packs merge, 60s cache)
 *   packs.js            community ghost-pack loading / merging
 *   metrics.js          the 50-event traffic ring (/metrics)
 *   llm.js              ctx.inject(['llm']) binding
 *   route-picker.js     provider/model discovery + cached default route
 *   prompts.js          system + user prompts for both model tiers
 *   candidates.js       output cleaning: echo guard / shingle guard / action rewrite
 *   predict-attempt.js  one model call with a hard budget
 *   predict-route.js    route choice + bad-route memory + fallback policy
 *   predict-lock.js     single-flight lock (cancel-not-busy, stale self-heal)
 *   predict.js          the prediction tier (/predict)
 *   suggest.js          the turn-suggestion tier (/suggest)
 *   probe.js            the diagnostic probe (/probe)
 *   http.js             trust fence + the seven routes
 *
 * This entry only wires the route table into the web server and exposes the
 * pure helpers the Node test suite asserts on.
 */
import { ROUTE_PREFIX } from './server/constants.js'
import { bindLlm } from './server/llm.js'
import { handle } from './server/http.js'
import { mergePacks, textOf } from './server/packs.js'
import { normalizeForCompare, parseCandidates, questionizeToAction } from './server/candidates.js'
import { buildAttemptRoutes, fallbackPolicyOf } from './server/predict-route.js'

export const name = 'dsh-ghost-completion'
export const inject = ['webServer']

/* Test seam: pure helpers for the Node test suite (no side effects). */
export const _internals = {
  mergePacks,
  textOf,
  questionizeToAction,
  fallbackPolicyOf,
  buildAttemptRoutes,
  parseCandidates,
  normalizeForCompare,
}

export function apply(ctx) {
  bindLlm(ctx)
  ctx.effect(
    () => ctx.webServer.register({ kind: 'prefix', path: ROUTE_PREFIX, handler: handle }),
    'dsh-ghost-completion: /dsh-ghost-completion/api dicts+predict routes',
  )
}
