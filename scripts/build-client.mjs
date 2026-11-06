/**
 * Build the shipped browser bundle from src/client/*.js.
 *
 * The DSH client graph resolves ONE bundle per package: the boot graph loads
 * `exports["./client"]` and registers its factory with
 * window.__ModuleLoader__.load. A browser bundle therefore cannot `import`
 * sibling files. This script keeps the source modular anyway: it concatenates
 * the modules (each a plain `GC.define(...)` file) inside the single loader
 * factory, and inlines src/shared/engine.js so the browser and the Node half
 * run the SAME engine code instead of two drifting copies.
 *
 * No dependencies, no parsing beyond a literal scan. Run `npm run build` after
 * editing src/client/**; tests/build.test.mjs fails when the artifact is stale.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const ROOT = new URL('../', import.meta.url)
const read = (relative) => readFileSync(new URL(relative, ROOT), 'utf8')

/** Module files in load order (order is cosmetic: define() only registers). */
export const MODULES = [
  'constants',
  'runtime',
  'text-model',
  'context',
  'stores',
  'dictionary',
  'config',
  'bridge',
  'settings-card',
  'overlay',
  'entry',
]

/** Host modules answered by the loader itself (require falls through to it). */
const HOST_MODULES = new Set(['react'])

const exportNamesOf = (source) => [...source.matchAll(/^export\s+(?:async\s+)?(?:function|const|let|class)\s+([A-Za-z_$][\w$]*)/gm)]
  .map((match) => match[1])

/** Turn the ESM engine into one inline GC module (same source, no drift). */
function engineModule() {
  const source = read('src/shared/engine.js')
  const names = exportNamesOf(source)
  const body = source.replace(/^export\s+/gm, '')
  return `/* ---- shared verbatim: src/shared/engine.js ---- */\nGC.define('engine', function (require) {\n  'use strict'\n${body}\n\n  return { ${names.join(', ')} }\n})`
}

export function build() {
  const parts = [engineModule()]
  for (const name of MODULES) parts.push(`/* ---- src/client/${name}.js ---- */\n${read(`src/client/${name}.js`).trimEnd()}`)

  /* Guard against a require() naming a module that does not exist: the runtime
     would silently fall through to the host loader and throw at import time. */
  const defined = new Set(['engine', ...MODULES])
  const missing = new Set()
  for (const part of parts) {
    for (const match of part.matchAll(/require\(['"]([^'"]+)['"]\)/g)) {
      const id = match[1]
      if (!defined.has(id) && !HOST_MODULES.has(id)) missing.add(id)
    }
  }
  if (missing.size > 0) throw new Error(`unknown client module(s): ${[...missing].join(', ')}`)

  return `/**
 * dsh-ghost-completion — client half (GENERATED — do not edit).
 *
 * Source of truth: src/client/*.js (one concern per file) + src/shared/engine.js.
 * Rebuild with: npm run build
 *
 * The DSH browser graph resolves exactly one bundle per package, so the modules
 * below are concatenated into this single factory at build time. Each module is
 * a plain GC.define(id, factory) registration; nothing here is transformed.
 *
 * The composer is a CONTENTEDITABLE rich editor ([data-composer-input], NOT a
 * textarea). The ghost is a position:fixed pale span parked at the caret's
 * client rect, repositioned on every recalc. TAB accepts the visible candidate
 * and cycles the rest; ESC dismisses until typing resumes.
 */
window.__ModuleLoader__.load({
  id: 'dsh-ghost-completion',
  factory: (hostRequire) => {
    const GC = (function () {
      const definitions = Object.create(null)
      const cache = Object.create(null)
      function require(id) {
        const cached = cache[id]
        if (cached !== undefined) return cached
        const factory = definitions[id]
        if (factory === undefined) return hostRequire(id)
        cache[id] = factory(require, {})
        return cache[id]
      }
      function define(id, factory) {
        if (definitions[id] !== undefined) throw new Error('duplicate client module: ' + id)
        definitions[id] = factory
      }
      return { define, require }
    })()

${parts.map((part) => part.replace(/^(?=.)/gm, '    ')).join('\n\n')}

    return GC.require('entry')
  },
})
`
}

const invokedDirectly = process.argv[1] !== undefined
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (invokedDirectly) {
  const artifact = build()
  writeFileSync(new URL('src/client.js', ROOT), artifact, 'utf8')
  console.log(`src/client.js: ${artifact.split('\n').length} lines, ${artifact.length} bytes`)
}
