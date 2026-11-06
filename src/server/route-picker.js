/**
 * Dynamic provider/model discovery.
 *
 * The host may expose several providers, and some expose no models at all in an
 * account environment (deepseek-official measured empty). Ask each provider for
 * its model list, skip empty ones, prefer the account/provider order, then pick
 * a known-good low-latency model.
 */
import { MODEL_CACHE_TTL_MS } from './constants.js'

/* provider/模型发现: 宿主可能有多个 provider 且其中一些在账户环境下没有任何模型
   (deepseek-official 实测 listModels 为空)。逐个 provider 问模型清单, 跳过空清单,
   优先账户 provider, 其次任何有模型的; 名字带 flash 的优先(快)。 */
let routeCache = null
let routeCacheAt = 0

/** Normalize a provider model list (strings or {id|model|name} entries) to ids. */
export function modelIdsOf(entries) {
  const list = Array.isArray(entries) ? entries : []
  return list.map((entry) => {
    if (entry === null || entry === undefined) return ''
    if (typeof entry === 'string') return entry
    if (typeof entry.id === 'string') return entry.id
    if (typeof entry.model === 'string') return entry.model
    if (typeof entry.name === 'string') return entry.name
    return ''
  }).filter((id) => id !== '')
}

function providerIdsOf(entries) {
  const list = Array.isArray(entries) ? entries : []
  return list.map((entry) => {
    if (entry === null || entry === undefined) return ''
    if (typeof entry === 'string') return entry
    if (typeof entry.id === 'string') return entry.id
    if (typeof entry.name === 'string') return entry.name
    return ''
  }).filter((id) => id !== '')
}

export async function pickRoute(llm, forceRefresh) {
  const now = Date.now()
  if (forceRefresh !== true && routeCache !== null && now - routeCacheAt < MODEL_CACHE_TTL_MS) return routeCache
  let providers = []
  try {
    providers = providerIdsOf(typeof llm.listProviders === 'function' ? await llm.listProviders() : [])
  } catch (error) { void error }
  const preferred = ['opencode-go', 'deepseek-account', 'deepseek-official']
  const ordered = preferred.concat(providers.filter((item) => !preferred.includes(item)))
  const candidates = []
  for (const provider of ordered) {
    let models = []
    try { models = modelIdsOf(await llm.listModels(provider)) } catch (error) { void error }
    if (models.length === 0) continue
    /* 同 provider 内挑一个又快又稳的: 优先已知好用的 flash 系列 */
    /* 实测可用性(2026-11): opencode-go 下 deepseek-v4-flash / glm-5.3-flash / kimi-k3 会返回 Model is unavailable, 故排在后面 */
    const known = ['claude-haiku-5-5', 'qwen3.8-flash', 'deepseek-v4.1-flash', 'glm-5.3-flash', 'deepseek-v4-pro', 'qwen3.8-max', 'mimo-v2.6-flash', 'deepseek-v4-flash', 'deepseek-flash']
    const byKnown = known.find((id) => models.indexOf(id) !== -1) || null
    const flash = models.find((id) => /flash/i.test(id)) || null
    candidates.push({ provider, model: byKnown || flash || models[0] })
  }
  /* No provider exposed a model list: stay on the documented default route
     instead of throwing (the old inline `provider` here was block-scoped and
     made this branch a ReferenceError). */
  if (candidates.length === 0) return { provider: ordered[0], model: 'deepseek-v4.1-flash', alternatives: [] }
  const primary = { provider: candidates[0].provider, model: candidates[0].model, alternatives: candidates.slice(1) }
  routeCache = primary
  routeCacheAt = now
  return primary
}

/** The cached default route as a display string (health surface). */
export function currentRoute() {
  return routeCache === null ? null : routeCache.provider + '/' + routeCache.model
}

/** Drop the discovery cache so the next request re-resolves providers. */
export function resetRouteCache() {
  routeCache = null
  routeCacheAt = 0
}
