/**
 * Pack tooling: the catalog must match the files on disk, and the validator
 * must actually reject malformed packs (otherwise `node scripts/pack.mjs index`
 * is a green light for anything).
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildIndex, readIndex, validateDirectory, validatePack } from '../scripts/pack.mjs'

test('every shipped pack passes validation', () => {
  const results = validateDirectory()
  assert.ok(results.length >= 1)
  for (const result of results) {
    assert.equal(result.ok, true, `${result.file}: ${result.errors.join('; ')}`)
  }
})

test('packs/index.json is not stale', () => {
  const written = JSON.parse(readFileSync(new URL('../packs/index.json', import.meta.url), 'utf8'))
  const fresh = buildIndex()
  assert.deepEqual(written.packs, fresh.packs, 'packs/index.json 过期：运行 node scripts/pack.mjs index')
})

test('readIndex falls back to a scan when the file is missing', () => {
  const packsDir = fileURLToPath(new URL('../packs/', import.meta.url))
  const catalog = readIndex(packsDir, path.join(packsDir, '__missing__.json'))
  assert.ok(Array.isArray(catalog.packs))
  assert.ok(catalog.packs.length >= 1)
})

test('validatePack rejects the shapes that would break the loader', () => {
  assert.equal(validatePack(null).ok, false)
  assert.equal(validatePack({ schemaVersion: 2, name: 'x', dicts: { nouns: ['a'] } }).ok, false)
  assert.equal(validatePack({ schemaVersion: 1, dicts: { nouns: ['a'] } }).ok, false)
  assert.equal(validatePack({ schemaVersion: 1, name: 'x', dicts: {} }).ok, false)
  assert.equal(validatePack({ schemaVersion: 1, name: 'x', dicts: { nouns: 'not-an-array' } }).ok, false)
  const good = validatePack({ schemaVersion: 1, name: 'x', dicts: { nouns: ['逻辑分析仪'] } })
  assert.equal(good.ok, true)
  assert.equal(good.summary.total, 1)
  assert.deepEqual(good.summary.counts, { nouns: 1, constraints: 0, commands: 0 })
})
