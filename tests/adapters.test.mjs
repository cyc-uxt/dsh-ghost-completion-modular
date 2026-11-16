/**
 * Adapter scaffolding guards.
 *
 * These adapters run inside hosts we cannot start here (VS Code, OpenCode), so
 * the tests check what is checkable: manifests are valid, entries parse, the
 * shared pipeline actually loads, and packaging metadata stays consistent.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { completeFor, directionFor, loadDictionary, searchEntries, stats } from '../adapters/common.mjs'

const root = (relative) => fileURLToPath(new URL(`../${relative}`, import.meta.url))

test('shared pipeline loads the shipped dictionary', () => {
  const dict = loadDictionary()
  assert.equal(dict.nouns.length, 208)
  assert.equal(dict.constraints.length, 389)
  assert.equal(dict.commands.length, 38)
  assert.ok(dict.index.length >= 635)
})

test('shared pipeline completes, searches and detects direction', () => {
  const candidates = completeFor('串口调', 3)
  assert.ok(candidates.length >= 1)
  assert.match(candidates[0].text, /串口调试/)

  const entries = searchEntries('用中文', 'constraints', 5)
  assert.ok(entries.length >= 1)
  assert.equal(entries[0].layer, 'constraints')

  const direction = directionFor(['串口', '烧录', '屏幕'])
  assert.match(direction.domain, /嵌入式/)
  assert.ok(direction.next.length > 0)

  assert.equal(stats().nouns, 208)
})

test('adapter manifests declare the project license and an existing entry', () => {
  for (const relative of ['adapters/vscode/package.json', 'adapters/opencode/package.json']) {
    const manifest = JSON.parse(readFileSync(root(relative), 'utf8'))
    assert.equal(manifest.license, 'AGPL-3.0-or-later', `${relative} license`)
    const entry = manifest.main ?? (manifest.exports !== undefined ? manifest.exports['.'] : undefined)
    assert.equal(typeof entry, 'string', `${relative} must declare an entry`)
    const target = `${relative.replace('/package.json', '')}/${entry.replace(/^\.\//, '')}`
    assert.ok(existsSync(root(target)), `${relative} entry missing: ${target}`)
    assert.doesNotThrow(() => execFileSync(process.execPath, ['--check', root(target)], { stdio: 'pipe' }), `${relative} entry must parse`)
  }
})

test('the opencode plugin declares its SDK dependency', () => {
  const manifest = JSON.parse(readFileSync(root('adapters/opencode/package.json'), 'utf8'))
  assert.ok(manifest.dependencies['@opencode/plugin'] !== undefined)
  assert.equal(manifest.type, 'module')
})
