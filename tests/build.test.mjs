/**
 * Artifact freshness: src/client.js is generated from src/client/*.js plus
 * src/shared/engine.js. Editing a module without rebuilding must fail here,
 * otherwise the browser keeps running stale code that no other test exercises.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { build, MODULES } from '../scripts/build-client.mjs'

test('src/client.js matches a fresh build of src/client/*.js', () => {
  const artifact = readFileSync(new URL('../src/client.js', import.meta.url), 'utf8')
  assert.equal(artifact, build(), 'src/client.js is stale — run: npm run build')
})

test('the bundle registers every module exactly once', () => {
  const artifact = readFileSync(new URL('../src/client.js', import.meta.url), 'utf8')
  for (const id of MODULES) {
    const registrations = (artifact.match(new RegExp(`GC\\.define\\((['"])${id}\\1`, 'g')) ?? []).length
    assert.equal(registrations, 1, `module "${id}" must be registered exactly once`)
  }
})

test('the browser bundle inlines the shared engine instead of a copy', () => {
  const artifact = readFileSync(new URL('../src/client.js', import.meta.url), 'utf8')
  const engine = readFileSync(new URL('../src/shared/engine.js', import.meta.url), 'utf8')
  /* The build strips `export ` and inlines the block unchanged. */
  const inlined = engine.replace(/^export\s+/gm, '').trimEnd()
  assert.ok(artifact.includes(inlined), 'engine body drifted from src/shared/engine.js')
})

test('no client module is left unregistered', () => {
  const artifact = readFileSync(new URL('../src/client.js', import.meta.url), 'utf8')
  const required = new Set([...artifact.matchAll(/require\(['"]([^'"]+)['"]\)/g)].map((match) => match[1]))
  const known = new Set(['engine', 'react', ...MODULES])
  const unknown = [...required].filter((id) => !known.has(id))
  assert.deepEqual(unknown, [], `unknown module ids required by the bundle: ${unknown.join(', ')}`)
})

test('no function has two homes', () => {
  /* A function defined in two modules is how the inline engine copy drifted
     from engine.js before, and how text-model.js briefly duplicated overlay.js.
     One definition, one owning module. */
  for (const dir of ['../src/client/', '../src/shared/']) {
    const owners = new Map()
    for (const name of readdirSync(new URL(dir, import.meta.url))) {
      if (!name.endsWith('.js')) continue
      const text = readFileSync(new URL(name, new URL(dir, import.meta.url)), 'utf8')
      for (const match of text.matchAll(/^\s*function\s+([A-Za-z_$][\w$]*)\s*\(/gm)) {
        const fn = match[1]
        const previous = owners.get(fn)
        assert.ok(
          previous === undefined || previous === name,
          `function "${fn}" is defined in both ${previous} and ${name}`,
        )
        owners.set(fn, name)
      }
    }
  }
})