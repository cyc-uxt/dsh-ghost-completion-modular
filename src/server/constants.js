/**
 * Host-side tuning constants and on-disk paths.
 *
 * Values are the ones measured in the field (see docs/ISSUES-AND-IMPROVEMENTS.md
 * C6): a 180-token output budget, a 6s hard stop, and a 400-character prefix tail
 * are what keep the end-to-end prediction inside a keystroke pause.
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** This file lives at <package>/src/server/constants.js. */
const SERVER_DIR = path.dirname(fileURLToPath(import.meta.url))
export const PKG_DIR = path.dirname(path.dirname(SERVER_DIR))
export const DICTS_PATH = path.join(PKG_DIR, 'assets', 'builtin-dicts.json')
export const PACKS_DIR = path.join(PKG_DIR, 'packs')

export const ROUTE_PREFIX = '/dsh-ghost-completion/api'

/** One full sentence per call: the composer already has an IME for single words. */
export const PREDICT_MAX_PREFIX = 400
export const PREDICT_MAX_CHARS = 96
export const PREDICT_BODY_LIMIT = 16 * 1024
export const PREDICT_MAX_TOKENS = 180
export const PREDICT_TIMEOUT_MS = 6_000

/** Provider/model discovery cache lifetime. */
export const MODEL_CACHE_TTL_MS = 10 * 60_000
