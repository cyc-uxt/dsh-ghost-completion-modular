/**
 * Lightweight traffic monitor: a 50-event in-memory ring of model calls
 * (kind / provider / model / ms / token counts), surfaced by GET /metrics and
 * rendered by the settings card.
 */

/* ---- 轻量流量监控(内存环, 最多 50 条) ---- */
const METRICS_MAX = 50
const metricEvents = []
let metricSeq = 0

export function recordMetric(entry) {
  metricSeq += 1
  metricEvents.push(Object.assign({ seq: metricSeq, at: Date.now() }, entry))
  while (metricEvents.length > METRICS_MAX) metricEvents.shift()
}

export function metricsSnapshot() {
  const events = metricEvents.slice()
  let inputTokens = 0
  let outputTokens = 0
  let totalMs = 0
  let okCount = 0
  for (const event of events) {
    inputTokens += Number(event.inputTokens) || 0
    outputTokens += Number(event.outputTokens) || 0
    totalMs += Number(event.ms) || 0
    if (event.ok === true) okCount += 1
  }
  return {
    events,
    totals: {
      count: events.length,
      okCount,
      inputTokens,
      outputTokens,
      avgMs: events.length === 0 ? 0 : Math.round(totalMs / events.length),
    },
  }
}
