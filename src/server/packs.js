/**
 * Community ghost-pack loading and merging (package/packs/*.json).
 *
 * Ghost-Pack Schema v1: { schemaVersion, dicts: {nouns, constraints, commands},
 * directions?, popularity?: { [text]: { shown, accepted } } } — the same shape
 * the client's exportPack() writes. Builtin entries and builtin directions win;
 * pack entries are appended as extra candidates, and popularity is forwarded to
 * the browser (the browser only adopts keys it has no local history for).
 */
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { PACKS_DIR } from './constants.js'

/* ---- 社区词包 (数据飞轮的社区层): package/packs/*.json 自动加载 ----
   Ghost-Pack Schema v1: { schemaVersion, dicts: {nouns, constraints, commands},
   directions?, popularity?: { [text]: { shown, accepted } } } — 与导出格式同构。
   内置词库与内置 directions 优先; 包内条目追加为附加候选, 热度统计以
   popularity 字段下发给浏览器(本地没有该条目统计时才采用)。 */

const PACKS_CACHE_TTL_MS = 60_000
let packsCache = null
let packsCacheAt = 0

export function textOf(entry) {
  if (typeof entry === 'string') return entry
  if (entry !== null && typeof entry === 'object' && typeof entry.text === 'string') return entry.text
  return ''
}

export function loadPacks() {
  const now = Date.now()
  if (packsCache !== null && now - packsCacheAt < PACKS_CACHE_TTL_MS) return packsCache
  const packs = []
  try {
    const names = readdirSync(PACKS_DIR).filter((name) => name.toLowerCase().endsWith('.json'))
    for (const name of names) {
      try {
        const parsed = JSON.parse(readFileSync(path.join(PACKS_DIR, name), 'utf8'))
        if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) packs.push({ name, pack: parsed })
      } catch (error) {
        console.warn('[dsh-ghost-completion] community pack unreadable, skipped: ' + name + ' (' + (error instanceof Error ? error.message : String(error)) + ')')
      }
    }
  } catch (error) {
    void error /* packs 目录不存在 = 没有社区包, 正常态 */
  }
  packsCache = packs
  packsCacheAt = now
  return packs
}

export function mergePacks(base, packs) {
  if (packs.length === 0) return base
  const merged = {
    version: typeof base.version === 'number' ? base.version : 1,
    nouns: Array.isArray(base.nouns) ? [...base.nouns] : [],
    constraints: Array.isArray(base.constraints) ? [...base.constraints] : [],
    commands: Array.isArray(base.commands) ? [...base.commands] : [],
  }
  if (base.directions !== undefined && base.directions !== null) merged.directions = base.directions
  const seen = new Set([
    ...merged.nouns.map(textOf),
    ...merged.constraints.map(textOf),
    ...merged.commands.map(textOf),
  ].map((text) => text.toLowerCase()))
  const popularity = {}
  for (const { pack } of packs) {
    const dicts = pack !== null && typeof pack === 'object' && pack.dicts !== null && typeof pack.dicts === 'object' ? pack.dicts : null
    if (dicts !== null) {
      for (const layer of ['nouns', 'constraints', 'commands']) {
        const list = dicts[layer]
        if (!Array.isArray(list)) continue
        for (const entry of list) {
          const text = textOf(entry)
          if (text === '' || seen.has(text.toLowerCase())) continue
          seen.add(text.toLowerCase())
          merged[layer].push(typeof entry === 'string' ? text : entry)
        }
      }
    }
    if (merged.directions === undefined && pack.directions !== undefined && pack.directions !== null && typeof pack.directions === 'object') {
      merged.directions = pack.directions
    }
    const pop = pack !== null && typeof pack === 'object' && pack.popularity !== null && typeof pack.popularity === 'object' && !Array.isArray(pack.popularity) ? pack.popularity : null
    if (pop !== null) {
      for (const [text, stat] of Object.entries(pop)) {
        const key = text.toLowerCase()
        const incoming = stat !== null && typeof stat === 'object' ? { shown: Number(stat.shown) || 0, accepted: Number(stat.accepted) || 0 } : { shown: 0, accepted: 0 }
        const current = popularity[key]
        popularity[key] = current === undefined ? incoming : {
          shown: Math.max(current.shown, incoming.shown),
          accepted: Math.max(current.accepted, incoming.accepted),
        }
      }
    }
  }
  if (Object.keys(popularity).length > 0) merged.popularity = popularity
  return merged
}

/* ---- 词库市场：packs/index.json 是分发目录 ----
   scripts/pack.mjs index 重新生成；这里只读，缺失时退化为「已加载的包列表」。 */
const PACK_INDEX_PATH = path.join(PACKS_DIR, 'index.json')

/** Catalog + load status for GET /api/packs. */
export function packsCatalog() {
  let catalog = null
  try {
    const parsed = JSON.parse(readFileSync(PACK_INDEX_PATH, 'utf8'))
    if (parsed !== null && typeof parsed === 'object' && Array.isArray(parsed.packs)) catalog = parsed
  } catch (error) {
    void error /* 没有 index.json：仍然把已加载的包报出去 */
  }
  const loaded = loadPacks().map((entry) => entry.name)
  return {
    catalog: catalog === null ? [] : catalog.packs,
    generatedAt: catalog === null ? null : (catalog.generatedAt ?? null),
    rejected: catalog === null ? [] : (catalog.rejected ?? []),
    loaded,
  }
}