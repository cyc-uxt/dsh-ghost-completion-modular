/**
 * Prediction diagnostics: the last raw output, chunk histogram, error and
 * per-route attempts, read by GET /health and POST /predict?debug=1.
 *
 * Kept apart from the prediction flow so the attempt layer can record a failure
 * without importing the orchestrator (and without a require cycle).
 */
let lastRaw = ''
let lastChunkTypes = {}
let lastError = ''
let lastAttempts = []

/** Record one completed prediction run. */
export function recordPrediction(result) {
  const value = result !== null && typeof result === 'object' ? result : {}
  lastRaw = typeof value.raw === 'string' ? value.raw : ''
  lastChunkTypes = value.chunkTypes !== null && typeof value.chunkTypes === 'object' ? value.chunkTypes : {}
  lastAttempts = Array.isArray(value.attempts) ? value.attempts : []
}

/** Record one failed step (adapter error, timeout, orchestrator failure). */
export function recordPredictError(message) {
  lastError = typeof message === 'string' ? message : String(message)
}

/** Snapshot for the health/debug surfaces. */
export function predictDiagnostics() {
  return { raw: lastRaw, chunkTypes: lastChunkTypes, error: lastError, attempts: lastAttempts }
}
