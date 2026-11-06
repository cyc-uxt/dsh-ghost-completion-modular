/**
 * The single-flight lock shared by the prediction and suggestion tiers.
 *
 * One model call at a time per process. A new request CANCELS the in-flight one
 * instead of answering \`busy\`: with a slow model, a strict busy lock turns every
 * later keystroke into a miss. A stale lock is force-released after the budget
 * plus a grace period, because some adapters never settle their stream.
 */
import { PREDICT_TIMEOUT_MS } from './constants.js'

let inFlight = false
let startedAt = 0
let controller = null

/** Whether a model call currently owns the lock. */
export function isPredictInFlight() {
  return inFlight
}

/** Release a lock whose owner never settled (budget + 5s grace). */
export function resetStalePredictLock() {
  if (inFlight !== true) return
  if (startedAt > 0 && Date.now() - startedAt < PREDICT_TIMEOUT_MS + 5_000) return
  console.warn('[dsh-ghost-completion] predict lock stale, resetting')
  inFlight = false
  startedAt = 0
  controller = null
}

/** Cancel the in-flight call, if any (new input wins over an older request). */
export function abortInflight() {
  if (controller === null) return
  try { controller.abort() } catch (error) { void error }
}

/** Take the lock for one request. */
export function beginPredict(next) {
  inFlight = true
  startedAt = Date.now()
  controller = next
}

/**
 * Release the lock. \`owner\` guards against a superseded request releasing the
 * lock its successor now owns.
 */
export function endPredict(owner) {
  if (controller === owner) controller = null
  inFlight = false
  startedAt = 0
}
