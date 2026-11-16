#!/usr/bin/env node
/**
 * Ghost-Pack tooling: validate a community pack, or rebuild packs/index.json.
 *
 * A pack is a single JSON file the server loads at boot (src/server/packs.js):
 *   { schemaVersion: 1, name, description?, license?, homepage?, author?,
 *     dicts: { nouns?: [], constraints?: [], commands?: [] },
 *     directions?, popularity? }
 *
 * Usage:
 *   node scripts/pack.mjs validate packs/engineering-zh.json [...]
 *   node scripts/pack.mjs index            # rebuild packs/index.json
 *   node scripts/pack.mjs new packs/my-pack.json --name my-pack
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const SCHEMA_VERSION = 1
export const LAYERS = ['nouns', 'constraints', 'commands']

const PKG_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PACKS_DIR = path.join(PKG_DIR, 'packs')
const INDEX_PATH = path.join(PACKS_DIR, 'index.json')

const textOf = (entry) => (typeof entry === 'string' ? entry : (entry !== null && typeof entry === 'object' && typeof entry.text === 'string' ? entry.text : null))

/** Validate one parsed pack. Returns { ok, errors, warnings, summary }. */
export function validatePack(pack, fileName = '') {
  const errors = []
  const warnings = []
  if (pack === null || typeof pack !== 'object' || Array.isArray(pack)) {
    return { ok: false, errors: ['顶层必须是对象'], warnings, summary: null }
  }
  if (pack.schemaVersion !== SCHEMA_VERSION) errors.push(`schemaVersion 必须是 ${SCHEMA_VERSION}，实际是 ${JSON.stringify(pack.schemaVersion)}`)
  if (typeof pack.name !== 'string' || pack.name.trim() === '') errors.push('缺少 name')
  if (pack.dicts === null || typeof pack.dicts !== 'object' || Array.isArray(pack.dicts)) {
    errors.push('缺少 dicts 对象')
    return { ok: false, errors, warnings, summary: null }
  }
  const counts = {}
  let total = 0
  for (const layer of LAYERS) {
    const list = pack.dicts[layer]
    if (list === undefined) { counts[layer] = 0; continue }
    if (!Array.isArray(list)) { errors.push(`dicts.${layer} 必须是数组`); counts[layer] = 0; continue }
    counts[layer] = list.length
    total += list.length
    for (const [index, entry] of list.entries()) {
      const text = textOf(entry)
      if (text === null) { errors.push(`dicts.${layer}[${index}] 必须是字符串或 {text} 对象`); continue }
      if (text.trim() === '') errors.push(`dicts.${layer}[${index}] 为空`)
      if (text.length > 120) warnings.push(`dicts.${layer}[${index}] 超过 120 字，可能不是短语`)
    }
  }
  if (total === 0) errors.push('至少要有 1 条词条')
  if (pack.license !== undefined && typeof pack.license !== 'string') warnings.push('license 应该是 SPDX 字符串')
  return { ok: errors.length === 0, errors, warnings, summary: { name: pack.name, file: fileName, counts, total, license: typeof pack.license === 'string' ? pack.license : '', description: typeof pack.description === 'string' ? pack.description : '', homepage: typeof pack.homepage === 'string' ? pack.homepage : '' } }
}

/** Validate every *.json under packs/ (index.json excluded). */
export function validateDirectory(packsDir = PACKS_DIR) {
  const results = []
  if (!existsSync(packsDir)) return results
  for (const name of readdirSync(packsDir)) {
    if (!name.toLowerCase().endsWith('.json') || name === 'index.json') continue
    const file = path.join(packsDir, name)
    try {
      const pack = JSON.parse(readFileSync(file, 'utf8'))
      results.push({ file: name, ...validatePack(pack, name) })
    } catch (error) {
      results.push({ file: name, ok: false, errors: [`JSON 解析失败: ${error instanceof Error ? error.message : String(error)}`], warnings: [], summary: null })
    }
  }
  return results
}

/** Build the catalog object written to packs/index.json. */
export function buildIndex(packsDir = PACKS_DIR) {
  const results = validateDirectory(packsDir)
  const packs = results.filter((result) => result.ok && result.summary !== null).map((result) => ({
    file: result.file,
    name: result.summary.name,
    description: result.summary.description,
    license: result.summary.license,
    homepage: result.summary.homepage,
    entries: result.summary.total,
    counts: result.summary.counts,
  }))
  return {
    schemaVersion: SCHEMA_VERSION,
    generatedAt: new Date().toISOString().slice(0, 10),
    packs,
    rejected: results.filter((result) => !result.ok).map((result) => ({ file: result.file, errors: result.errors })),
  }
}

export function writeIndex(packsDir = PACKS_DIR, indexPath = INDEX_PATH) {
  const catalog = buildIndex(packsDir)
  writeFileSync(indexPath, `${JSON.stringify(catalog, null, 2)}\n`, 'utf8')
  return catalog
}

/** Catalog for the HTTP layer: the written index, or a fresh scan if absent. */
export function readIndex(packsDir = PACKS_DIR, indexPath = INDEX_PATH) {
  if (existsSync(indexPath)) {
    try {
      const parsed = JSON.parse(readFileSync(indexPath, 'utf8'))
      if (parsed !== null && typeof parsed === 'object' && Array.isArray(parsed.packs)) return parsed
    } catch (error) { void error }
  }
  return buildIndex(packsDir)
}

const invokedDirectly = process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (invokedDirectly) {
  const [command, ...rest] = process.argv.slice(2)
  if (command === 'validate') {
    const targets = rest.filter((item) => !item.startsWith('--'))
    const files = targets.length > 0 ? targets : validateDirectory().map((result) => path.join(PACKS_DIR, result.file))
    let failed = 0
    for (const file of files) {
      let pack = null
      try { pack = JSON.parse(readFileSync(file, 'utf8')) } catch (error) {
        console.error(`✗ ${path.basename(file)}: JSON 解析失败 (${error.message})`)
        failed += 1
        continue
      }
      const result = validatePack(pack, path.basename(file))
      if (result.ok) {
        console.log(`✓ ${path.basename(file)}: ${result.summary.total} 条 (${LAYERS.map((layer) => `${layer} ${result.summary.counts[layer]}`).join(' / ')})`)
      } else {
        failed += 1
        console.error(`✗ ${path.basename(file)}:`)
        for (const error of result.errors) console.error(`  - ${error}`)
      }
      for (const warning of result.warnings) console.warn(`  ! ${warning}`)
    }
    process.exit(failed === 0 ? 0 : 1)
  } else if (command === 'index') {
    const catalog = writeIndex()
    console.log(`packs/index.json: ${catalog.packs.length} 个包，拒绝 ${catalog.rejected.length} 个`)
    for (const pack of catalog.packs) console.log(`  - ${pack.name} (${pack.file}) ${pack.entries} 条`)
    for (const rejected of catalog.rejected) console.error(`  ✗ ${rejected.file}: ${rejected.errors.join('; ')}`)
    process.exit(catalog.rejected.length === 0 ? 0 : 1)
  } else if (command === 'new') {
    const target = rest.find((item) => !item.startsWith('--'))
    if (target === undefined) { console.error('用法: node scripts/pack.mjs new packs/<name>.json --name <name>'); process.exit(2) }
    const nameFlag = rest.indexOf('--name')
    const name = nameFlag >= 0 ? rest[nameFlag + 1] : path.basename(target, '.json')
    const template = {
      schemaVersion: SCHEMA_VERSION,
      name,
      description: '（一句话说明这个包补什么）',
      license: 'CC0-1.0',
      author: '',
      homepage: '',
      dicts: { nouns: [], constraints: [{ text: '先给方案再动手改', cat: 'custom' }], commands: [] },
      popularity: {},
    }
    writeFileSync(path.resolve(target), `${JSON.stringify(template, null, 2)}\n`, 'utf8')
    console.log(`已创建 ${target}（注意 dicts 里别和内置词条重复，重复条目会被服务端去重丢弃）`)
  } else {
    console.log('用法: node scripts/pack.mjs <validate|index|new> [args]')
    process.exit(2)
  }
}
