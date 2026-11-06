/**
 * Builtin dictionary serving (assets/builtin-dicts.json) merged with packs.
 *
 * A missing or unreadable asset answers the SAME ok-shaped body with empty
 * layers: the client already degrades to an empty builtin dictionary, so a
 * broken install never breaks the composer. The asset is read at most once per
 * minute so a hot composer never re-reads it on every keystroke.
 */
import { readFileSync } from 'node:fs'
import { DICTS_PATH } from './constants.js'
import { loadPacks, mergePacks } from './packs.js'

export function emptyDicts() {
  return { version: 1, nouns: [], constraints: [], commands: [] }
}

/* Small cache: the asset is read at most once per minute, so a hot composer
   never re-reads the file on every keystroke across sessions, and a dictionary
   fix picked up on a reload is honored. */
const DICTS_CACHE_TTL_MS = 60_000
let dictsCache = null
let dictsCacheAt = 0

export function loadDicts() {
  const now = Date.now()
  if (dictsCache !== null && now - dictsCacheAt < DICTS_CACHE_TTL_MS) return dictsCache
  let base = null
  try {
    const parsed = JSON.parse(readFileSync(DICTS_PATH, 'utf8'))
    base = parsed !== null && typeof parsed === 'object' ? parsed : emptyDicts()
  } catch (error) {
    console.warn('[dsh-ghost-completion] builtin dictionary not readable (' + DICTS_PATH + '), serving an empty one: '
      + (error instanceof Error ? error.message : String(error)))
    base = emptyDicts()
  }
  dictsCache = mergePacks(base, loadPacks())
  dictsCacheAt = now
  return dictsCache
}
