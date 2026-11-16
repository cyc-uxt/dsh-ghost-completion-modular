/**
 * Platform-neutral access to the completion pipeline.
 *
 * The DSH half talks to a browser overlay and a host `llm` service. Every other
 * host (MCP clients, VS Code, OpenCode) only needs the deterministic part:
 * dictionary + engine. This module is that seam — no DOM, no host services.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildIndex, complete, detectDirection, locateToken, normalizeText } from '../src/shared/engine.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const PKG_DIR = path.dirname(HERE)
const DICTS_PATH = path.join(PKG_DIR, 'assets', 'builtin-dicts.json')
const PACKS_DIR = path.join(PKG_DIR, 'packs')

export const LAYERS = ['nouns', 'constraints', 'commands']

const textOf = (entry) => {
  if (typeof entry === 'string') return entry
  if (entry !== null && typeof entry === 'object' && typeof entry.text === 'string') return entry.text
  return ''
}

let cache = null

/** Load builtin dictionary + community packs once, and build the completion index. */
export function loadDictionary() {
  if (cache !== null) return cache
  const base = JSON.parse(readFileSync(DICTS_PATH, 'utf8'))
  const layers = {
    nouns: Array.isArray(base.nouns) ? [...base.nouns] : [],
    constraints: Array.isArray(base.constraints) ? [...base.constraints] : [],
    commands: Array.isArray(base.commands) ? [...base.commands] : [],
  }
  const seen = new Set(
    [...layers.nouns, ...layers.constraints, ...layers.commands]
      .map(textOf).map(normalizeText).filter((key) => key !== ''),
  )
  let packCount = 0
  if (existsSync(PACKS_DIR)) {
    for (const name of readdirSync(PACKS_DIR)) {
      if (!name.toLowerCase().endsWith('.json') || name === 'index.json') continue
      let pack = null
      try { pack = JSON.parse(readFileSync(path.join(PACKS_DIR, name), 'utf8')) } catch (error) { void error; continue }
      const dicts = pack !== null && typeof pack === 'object' && pack.dicts !== null && typeof pack.dicts === 'object' ? pack.dicts : null
      if (dicts === null) continue
      for (const layer of LAYERS) {
        const list = Array.isArray(dicts[layer]) ? dicts[layer] : []
        for (const entry of list) {
          const text = textOf(entry)
          const key = normalizeText(text)
          if (text === '' || key === '' || seen.has(key)) continue
          seen.add(key)
          layers[layer].push(entry)
          packCount += 1
        }
      }
    }
  }
  cache = {
    version: typeof base.version === 'number' ? base.version : 1,
    ...layers,
    directions: base.directions !== undefined ? base.directions : null,
    packCount,
    index: buildIndex(layers, {}),
  }
  return cache
}

/** Completion candidates for the token in front of the caret. */
export function completeFor(prefix, limit = 5) {
  const dict = loadDictionary()
  const text = typeof prefix === 'string' ? prefix : String(prefix ?? '')
  const capped = Math.max(1, Math.min(Number(limit) || 5, 20))
  const located = locateToken(text, text.length)
  const token = located === null ? '' : located.token
  return complete(dict.index, text, text.length).slice(0, capped).map((cand) => ({
    text: token + cand.insert,
    insert: cand.insert,
    layer: cand.layer,
  }))
}

/** Substring search over the dictionary (optionally one layer). */
export function searchEntries(query, layer, limit = 20) {
  const dict = loadDictionary()
  const needle = normalizeText(query)
  const layers = LAYERS.includes(layer) ? [layer] : LAYERS
  const capped = Math.max(1, Math.min(Number(limit) || 20, 100))
  const out = []
  for (const name of layers) {
    for (const entry of dict[name]) {
      const text = textOf(entry)
      if (text === '') continue
      if (needle !== '' && normalizeText(text).includes(needle) !== true) continue
      out.push({ text, layer: name, hint: entry !== null && typeof entry === 'object' && typeof entry.hint === 'string' ? entry.hint : '', cat: entry !== null && typeof entry === 'object' && typeof entry.cat === 'string' ? entry.cat : '' })
      if (out.length >= capped) return out
    }
  }
  return out
}

/** Session direction: which domain the tokens point at, and where it goes next. */
export function directionFor(tokens) {
  const dict = loadDictionary()
  const list = Array.isArray(tokens)
    ? tokens.map((token) => String(token))
    : String(tokens ?? '').split(/[\s,，、;；]+/).filter((token) => token !== '')
  const direction = detectDirection(dict.directions, list)
  if (direction === null) return null
  const next = direction.nextStage
  return {
    domain: direction.name,
    stageIndex: direction.stageIndex,
    stage: direction.stage !== null && Array.isArray(direction.stage.keywords) ? direction.stage.keywords : [],
    next: next !== null && next !== undefined && Array.isArray(next.suggest) ? next.suggest : [],
  }
}

/** Dictionary size summary (useful for `ghost_stats` and diagnostics). */
export function stats() {
  const dict = loadDictionary()
  return {
    version: dict.version,
    nouns: dict.nouns.length,
    constraints: dict.constraints.length,
    commands: dict.commands.length,
    packs: dict.packCount,
    domains: dict.directions !== null && Array.isArray(dict.directions.domains) ? dict.directions.domains.length : 0,
  }
}
