GC.define('constants', function () {
  'use strict'

  const NS = 'dsh-ghost-completion'
  const SETTINGS_KEY = 'dsh-ghost-completion'
  /* API base is MOUNT-RELATIVE (no leading slash): fetch resolves it against
     document.baseURI, which dsh serves as the mount the page was loaded from —
     the origin root, or a prefix-stripping proxy's sub-path. */
  const API_BASE = NS + '/api'

  const LS_LEARNED = NS + '.learned.v1'
  const LS_ENABLED = NS + '.enabled'
  const LS_ACCEPTED = NS + '.accepted.v1'
  const LS_CUSTOM = NS + '.custom.v1'
  const LS_KEYS = NS + '.keys.v1'
  const LS_MODEL = NS + '.model.v1'
  const LS_ROUTE = NS + '.route.v1'
  const LS_FALLBACK = NS + '.fallback.v1'
  const LS_LAYERS = NS + '.layers.v1'

  const LEARNED_CAP = 500
  const ACCEPTED_CAP = 2000
  const WRITE_THROTTLE_MS = 2000
  const RECALC_DEBOUNCE_MS = 60
  const RESCAN_THROTTLE_MS = 120
  const GHOST_MAX_CHARS = 120
  const PREDICT_IDLE_MS = 400
  const PREDICT_MIN_PREFIX = 2
  const PREDICT_CACHE_MAX = 50

  const GHOST_COLOR_LOCAL = 'var(--dsw-alias-fg-muted, rgba(128,128,128,.55))'
  const GHOST_COLOR_LLM = 'var(--dsw-alias-accent-muted, rgba(96,140,215,.6))'
  const GHOST_COLOR_SUGGEST = 'var(--dsw-alias-fg-muted, rgba(150,120,60,.65))'

  return {
    NS, SETTINGS_KEY, API_BASE,
    LS_LEARNED, LS_ENABLED, LS_ACCEPTED, LS_CUSTOM, LS_KEYS, LS_MODEL,
    LS_ROUTE, LS_FALLBACK, LS_LAYERS,
    LEARNED_CAP, ACCEPTED_CAP, WRITE_THROTTLE_MS, RECALC_DEBOUNCE_MS,
    RESCAN_THROTTLE_MS, GHOST_MAX_CHARS, PREDICT_IDLE_MS, PREDICT_MIN_PREFIX,
    PREDICT_CACHE_MAX, GHOST_COLOR_LOCAL, GHOST_COLOR_LLM, GHOST_COLOR_SUGGEST,
  }
})
