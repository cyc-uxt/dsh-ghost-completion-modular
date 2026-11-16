/**
 * HTTP plumbing: the trust fence and the seven read surfaces.
 *
 * The routes are mounted on DSH's own web server, so they are same-origin by
 * construction. A request is served only when the Host header names a loopback
 * authority or the browser marks the request as same-origin (Sec-Fetch-Site) —
 * a cross-site page cannot forge that header.
 */
import { ROUTE_PREFIX, PREDICT_BODY_LIMIT, PREDICT_MAX_PREFIX } from './constants.js'
import { loadDicts } from './dicts.js'
import { packsCatalog } from './packs.js'
import { isLlmBound, resolveLlm } from './llm.js'
import { currentRoute } from './route-picker.js'
import { metricsSnapshot } from './metrics.js'
import { predictDiagnostics } from './predict-diagnostics.js'
import { runPredict } from './predict.js'
import { runSuggest } from './suggest.js'
import { runProbe } from './probe.js'

/* ============================== http plumbing ============================== */

function headerOf(req, name) {
  const value = req.headers[name]
  if (Array.isArray(value)) return value[0]
  return value
}

/** Loopback authority, or a same-origin browser request (desktop shell / remote UI). */
function isTrusted(req) {
  const host = headerOf(req, 'host')
  if (host === undefined || host === '') return false
  const hostname = host.replace(/^\[/, '').replace(/\]:\d+$/, '').replace(/:\d+$/, '')
  if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1' || hostname === '0.0.0.0') return true
  if (/^127\./.test(hostname)) return true
  const site = headerOf(req, 'sec-fetch-site')
  return site === 'same-origin' || site === 'same-site'
}

function sendJson(res, status, body) {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(text),
  })
  res.end(text)
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) { reject(new Error('body too large')); req.destroy(); return }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

export async function handle(req, res) {
  if (!isTrusted(req)) {
    sendJson(res, 403, { ok: false, error: { code: 'forbidden', message: 'forbidden' } })
    return
  }
  const pathname = new URL(req.url === undefined ? '/' : req.url, 'http://dsh.internal').pathname
  try {
    if (req.method === 'GET' && pathname === ROUTE_PREFIX + '/dicts') {
      sendJson(res, 200, { ok: true, data: loadDicts() })
      return
    }
    if (req.method === 'GET' && pathname === ROUTE_PREFIX + '/providers') {
      const llm = resolveLlm()
      if (llm === null) {
        sendJson(res, 200, { ok: false, error: { code: 'llm-unavailable', message: 'llm service not bound' } })
        return
      }
      const out = { providers: [], models: {} }
      try {
        const providers = typeof llm.listProviders === 'function' ? await llm.listProviders() : []
        out.providers = Array.isArray(providers) ? providers.map((item) => (item !== null && typeof item === 'object' ? (item.id || item.name || JSON.stringify(item).slice(0, 80)) : String(item))) : []
      } catch (error) { out.providersError = error instanceof Error ? error.message : String(error) }
      for (const provider of out.providers) {
        try {
          const models = await llm.listModels(provider)
          out.models[provider] = Array.isArray(models)
            ? models.map((item) => (item !== null && typeof item === 'object' ? (item.id || item.model || item.name || JSON.stringify(item).slice(0, 120)) : String(item)))
            : []
        } catch (error) { out.models[provider] = ['ERR: ' + (error instanceof Error ? error.message : String(error))] }
      }
      sendJson(res, 200, { ok: true, data: out })
      return
    }
    if (req.method === 'GET' && pathname === ROUTE_PREFIX + '/packs') {
      sendJson(res, 200, { ok: true, data: packsCatalog() })
      return
    }
    if (req.method === 'GET' && pathname === ROUTE_PREFIX + '/metrics') {
      sendJson(res, 200, { ok: true, data: metricsSnapshot() })
      return
    }
    if (req.method === 'GET' && pathname === ROUTE_PREFIX + '/health') {
      const dicts = loadDicts()
      const diag = predictDiagnostics()
      sendJson(res, 200, {
        ok: true,
        data: {
          llmBound: isLlmBound(),
          model: currentRoute(),
          chunkTypes: diag.chunkTypes,
          error: diag.error,
          attempts: diag.attempts,
          nouns: Array.isArray(dicts.nouns) ? dicts.nouns.length : 0,
          constraints: Array.isArray(dicts.constraints) ? dicts.constraints.length : 0,
          commands: Array.isArray(dicts.commands) ? dicts.commands.length : 0,
          domains: dicts.directions !== undefined && dicts.directions !== null && Array.isArray(dicts.directions.domains) ? dicts.directions.domains.length : 0,
          popularityKeys: dicts.popularity !== undefined && dicts.popularity !== null ? Object.keys(dicts.popularity).length : 0,
        },
      })
      return
    }
    if (req.method === 'POST' && pathname === ROUTE_PREFIX + '/predict') {
      if (isLlmBound() === false) {
        sendJson(res, 200, { ok: false, error: { code: 'llm-unavailable', message: 'harness llm service is not available here' } })
        return
      }
      const raw = await readBody(req, PREDICT_BODY_LIMIT)
      let body = null
      try { body = JSON.parse(raw) } catch (error) { void error }
      /* 前缀可以为空: 空输入框也要能预测「接下来会打的第一句话」 */
      const prefix = body !== null && typeof body === 'object' && typeof body.prefix === 'string' ? body.prefix : ''
      if (prefix.length > 4000) {
        sendJson(res, 200, { ok: false, error: { code: 'prefix-too-long', message: 'prefix too long' } })
        return
      }
      const context = body !== null && typeof body === 'object' && body.context !== undefined && body.context !== null && typeof body.context === 'object' && !Array.isArray(body.context) ? body.context : null
      const result = await runPredict(prefix.slice(-PREDICT_MAX_PREFIX), context)
      if (body !== null && typeof body === 'object' && body.debug === true && result !== null && typeof result === 'object') {
        const diag = predictDiagnostics()
        result.debug = {
          raw: String(diag.raw || '').slice(0, 1200),
          transcriptCount: context !== null && Array.isArray(context.transcript) ? context.transcript.length : 0,
          transcriptChars: context !== null && Array.isArray(context.transcript)
            ? context.transcript.reduce((sum, item) => sum + (item !== null && typeof item === 'object' && typeof item.text === 'string' ? item.text.length : 0), 0)
            : 0,
          model: currentRoute(),
          chunkTypes: diag.chunkTypes,
          error: diag.error,
          attempts: diag.attempts,
        }
      }
      sendJson(res, 200, result)
      return
    }
    if (req.method === 'POST' && pathname === ROUTE_PREFIX + '/suggest') {
      const raw = await readBody(req, PREDICT_BODY_LIMIT)
      let body = null
      try { body = JSON.parse(raw) } catch (error) { void error }
      const context = body !== null && typeof body === 'object' && body.context !== undefined && body.context !== null && typeof body.context === 'object' && !Array.isArray(body.context) ? body.context : null
      const result = await runSuggest(context)
      sendJson(res, 200, result)
      return
    }
    if (req.method === 'POST' && pathname === ROUTE_PREFIX + '/probe') {
      const raw = await readBody(req, PREDICT_BODY_LIMIT)
      let body = null
      try { body = JSON.parse(raw) } catch (error) { void error }
      const prompt = body !== null && typeof body === 'object' && typeof body.prompt === 'string' && body.prompt !== '' ? body.prompt : '用一句中文打个招呼'
      const variant = body !== null && typeof body === 'object' && typeof body.variant === 'string' ? body.variant : 'all'
      const sessionId = body !== null && typeof body === 'object' && typeof body.sessionId === 'string' ? body.sessionId : ''
      const bodyRoute = body !== null && typeof body === 'object' && body.route !== null && typeof body.route === 'object' ? body.route : null
      const result = await runProbe(variant, prompt, sessionId, bodyRoute)
      sendJson(res, 200, result)
      return
    }
    sendJson(res, req.method === 'GET' || req.method === 'POST' ? 404 : 405, {
      ok: false,
      error: { code: req.method === 'GET' || req.method === 'POST' ? 'not-found' : 'method-error', message: 'unknown resource or method' },
    })
  } catch (error) {
    sendJson(res, 500, { ok: false, error: { code: 'internal', message: error instanceof Error ? error.message : String(error) } })
  }
}
