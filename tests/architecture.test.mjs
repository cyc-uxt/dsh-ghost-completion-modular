/**
 * Architecture guards — the contract that keeps a change from leaking.
 *
 * These assertions fail when a module starts reaching across a boundary that
 * was deliberately closed, which is exactly how "改一个地方" turns into
 * "改五个地方". They are cheap and static; they do not test behaviour.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

const CLIENT_DIR = new URL('../src/client/', import.meta.url)
const SERVER_DIR = new URL('../src/server/', import.meta.url)
const ROOT = new URL('../', import.meta.url)

const read = (url) => readFileSync(url, 'utf8')

/** Every client module id and the ids it depends on. */
function clientGraph() {
  const graph = new Map()
  for (const name of readdirSync(CLIENT_DIR)) {
    if (!name.endsWith('.js')) continue
    const id = name.replace(/\.js$/, '')
    const text = read(new URL(name, CLIENT_DIR))
    const deps = new Set()
    for (const match of text.matchAll(/require\(['"]([^'"]+)['"]\)/g)) {
      if (match[1] !== 'react' && match[1] !== 'engine') deps.add(match[1])
    }
    graph.set(id, deps)
  }
  return graph
}

/** Every server module id and the ids it depends on (relative ESM imports). */
function serverGraph() {
  const graph = new Map()
  for (const name of readdirSync(SERVER_DIR)) {
    if (!name.endsWith('.js')) continue
    const id = name.replace(/\.js$/, '')
    const text = read(new URL(name, SERVER_DIR))
    const deps = new Set()
    for (const match of text.matchAll(/^\s*import\s+[^'"]*from\s+['"](.+)['"]/gm)) {
      if (match[1].startsWith('.')) deps.add(match[1].replace(/^\.\//, '').replace(/\.js$/, ''))
    }
    graph.set(id, deps)
  }
  return graph
}

const hasCycle = (graph) => {
  const state = new Map()
  const walk = (id, trail) => {
    if (state.get(id) === 'done') return null
    if (state.get(id) === 'open') return [...trail, id]
    state.set(id, 'open')
    for (const dep of graph.get(id) ?? []) {
      if (!graph.has(dep)) continue
      const cycle = walk(dep, [...trail, id])
      if (cycle !== null) return cycle
    }
    state.set(id, 'done')
    return null
  }
  for (const id of graph.keys()) {
    const cycle = walk(id, [])
    if (cycle !== null) return cycle
  }
  return null
}

test('client module graph is acyclic', () => {
  assert.equal(hasCycle(clientGraph()), null)
})

test('server module graph is acyclic', () => {
  assert.equal(hasCycle(serverGraph()), null)
})

test('leaf modules are not imported by core modules', () => {
  /* Leaves are the edges of the change graph: nothing may depend on them, so
     editing them can never ripple. */
  const clientLeaves = ['settings-card', 'bridge', 'overlay', 'entry']
  const graph = clientGraph()
  for (const [id, deps] of graph) {
    for (const leaf of clientLeaves) {
      /* entry is the composition root: it is the one place allowed to wire leaves. */
      if (id === leaf || id === 'entry') continue
      assert.ok(!deps.has(leaf), `${id} must not import the leaf module ${leaf}`)
    }
  }
  const serverGraphMap = serverGraph()
  for (const [id, deps] of serverGraphMap) {
    if (id === 'index') continue
    assert.ok(!deps.has('http'), `${id} must not import the route table (http)`)
  }
})

test('storage keys stay inside their owning module', () => {
  const owners = {
    LS_LEARNED: ['stores', 'constants'],
    LS_ACCEPTED: ['stores', 'constants'],
    LS_ENABLED: ['config', 'constants'],
    LS_LAYERS: ['config', 'constants'],
    LS_ROUTE: ['config', 'constants'],
    LS_FALLBACK: ['config', 'constants'],
    LS_KEYS: ['config', 'constants'],
    LS_CUSTOM: ['dictionary', 'constants'],
  }
  for (const name of readdirSync(CLIENT_DIR)) {
    if (!name.endsWith('.js')) continue
    const id = name.replace(/\.js$/, '')
    const text = read(new URL(name, CLIENT_DIR))
    for (const [key, allowed] of Object.entries(owners)) {
      if (!new RegExp(`\\b${key}\\b`).test(text)) continue
      assert.ok(allowed.includes(id), `${id} reads ${key}; only ${allowed.join('/')} may own it`)
    }
  }
})

test('only stores/config/dictionary touch localStorage', () => {
  const allowed = new Set(['stores', 'config', 'dictionary'])
  for (const name of readdirSync(CLIENT_DIR)) {
    if (!name.endsWith('.js')) continue
    const id = name.replace(/\.js$/, '')
    if (allowed.has(id)) continue
    assert.ok(!read(new URL(name, CLIENT_DIR)).includes('localStorage'), `${id} must go through the owning module instead of localStorage`)
  }
})

test('no module grows past its budget', () => {
  /* Budgets exist to force a split before a file becomes a new monolith. */
  const budgets = { 'src/client/overlay.js': 1500, 'src/client/settings-card.js': 450, 'src/server/http.js': 200 }
  for (const [file, max] of Object.entries(budgets)) {
    const lines = read(new URL(file, ROOT)).split('\n').length
    assert.ok(lines <= max, `${file}: ${lines} lines exceeds the ${max}-line budget — split it`)
  }
})
