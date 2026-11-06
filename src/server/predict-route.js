/**
 * Route selection for a prediction request.
 *
 * A request is served only by the user-selected route (or the discovered
 * default). Retrying inside the SAME provider is opt-in; crossing providers is
 * not implemented at all, because a silent provider switch is what once billed
 * an account channel the user had not chosen.
 */
import { modelIdsOf } from './route-picker.js'

export function routeFromContext(context) {
  if (context === null || context === undefined || typeof context !== 'object') return null
  const route = context.route
  if (route === null || route === undefined || typeof route !== 'object') return null
  const provider = typeof route.provider === 'string' ? route.provider : ''
  const model = typeof route.model === 'string' ? route.model : ''
  if (provider === '' || model === '') return null
  return { provider, model }
}

/* 坏路由记忆: 某 provider/model 实测返回空(常见 provider 侧 Model is unavailable),
   10 分钟内不再优先尝试, 避免每次都等一次失败再降级。 */
const badRoutes = new Map()

function routeKeyOf(route) {
  return String(route.provider) + '/' + String(route.model)
}

export function markBadRoute(route) {
  badRoutes.set(routeKeyOf(route), Date.now())
}

export function isBadRoute(route) {
  const at = badRoutes.get(routeKeyOf(route))
  if (at === undefined) return false
  if (Date.now() - at > 10 * 60_000) {
    badRoutes.delete(routeKeyOf(route))
    return false
  }
  return true
}

/* 回退策略(用户可控, 默认最严):
     'none'          只打选定的那一个路由; 失败就算了, 绝不换 provider/模型
     'same-provider' 仅当用户显式开启时: 同 provider 内换模型重试
   跨 provider 回退永远不存在 —— 避免"选了套餐却扣原厂 token"。 */
export function fallbackPolicyOf(context) {
  if (context === null || context === undefined || typeof context !== 'object') return 'none'
  return context.fallback === 'same-provider' ? 'same-provider' : 'none'
}

export async function buildAttemptRoutes(llm, picked, override, context) {
  const primary = override !== null
    ? { provider: override.provider, model: override.model }
    : { provider: picked.provider, model: picked.model }
  const routes = [primary]
  if (fallbackPolicyOf(context) !== 'same-provider') return routes
  /* 同 provider 内换模型: 取该 provider 的模型清单, 排除已选的那个 */
  try {
    const models = modelIdsOf(await llm.listModels(primary.provider))
    let added = 0
    for (const model of models) {
      if (model === primary.model) continue
      routes.push({ provider: primary.provider, model })
      added += 1
      if (added >= 2) break
    }
  } catch (error) {
    void error
  }
  return routes
}
