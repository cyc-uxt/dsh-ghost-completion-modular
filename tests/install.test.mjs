/**
 * Installer guards.
 *
 * The installer is the first thing a stranger (or an AI agent) runs, so it must
 * be safe by default: dry-run unless --apply, and --apply must copy exactly the
 * runtime files and never touch a profile it was not told about.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildPlan, parseArgs } from '../scripts/install.mjs'

const SCRIPT = fileURLToPath(new URL('../scripts/install.mjs', import.meta.url))

test('parseArgs understands both --flag value and --flag=value', () => {
  const a = parseArgs(['--target', 'mcp', '--profile', 'desktop', '--apply'])
  assert.equal(a.target, 'mcp')
  assert.equal(a.profile, 'desktop')
  assert.equal(a.apply, true)
  const b = parseArgs(['--target=all', '--dir=/tmp/x'])
  assert.equal(b.target, 'all')
  assert.equal(b.dir, '/tmp/x')
})

test('default plan installs into the DSH profile and is dry-run', () => {
  const plan = buildPlan({ target: 'all', profile: 'desktop', dir: '', apply: false })
  assert.equal(plan.targets.length, 4)
  const register = plan.steps.find((step) => step.title.includes('注册'))
  assert.ok(register !== undefined)
  assert.match(register.command, /(dsh plugin|pnpm --dir)/)
  /* 复制与注册是 apply 步骤；验证步骤永远只打印 */
  const verify = plan.steps.find((step) => step.title.includes('验证'))
  assert.equal(verify.apply, false)
})

test('a missing profile is warned about instead of guessed', () => {
  const plan = buildPlan({ target: 'dsh', profile: '', dir: '', apply: false })
  assert.ok(plan.warnings.length >= 1)
  assert.match(plan.warnings[0], /profile/)
})

test('--apply copies exactly the runtime files into --dir', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ghost-install-'))
  try {
    const output = execFileSync(process.execPath, [SCRIPT, '--target', 'dsh', '--dir', dir, '--apply'], { encoding: 'utf8' })
    assert.match(output, /已复制运行时文件/)
    for (const relative of ['package.json', 'dsh.plugin.json', 'cordis.patch.yml', 'src/index.js', 'src/client.js', 'assets/builtin-dicts.json', 'adapters/mcp/server.mjs']) {
      assert.ok(existsSync(path.join(dir, relative)), `missing after install: ${relative}`)
    }
    /* 开发用文件不应被搬过去 */
    assert.equal(existsSync(path.join(dir, '.git')), false)
    assert.equal(existsSync(path.join(dir, 'tests')), false)
    const manifest = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'))
    assert.equal(manifest.name, 'dsh-ghost-completion')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('--help exits cleanly and documents --apply', () => {
  const output = execFileSync(process.execPath, [SCRIPT, '--help'], { encoding: 'utf8' })
  assert.match(output, /--apply/)
  assert.match(output, /dry-run/)
})

test('mcp-only plans point at a server file that exists', () => {
  const plan = buildPlan({ target: 'mcp', profile: '', dir: '', apply: false })
  const step = plan.steps[0]
  const match = /node "(.+?)"/.exec(step.command)
  assert.ok(match !== null, 'mcp step must name a server file')
  assert.ok(existsSync(match[1]), `referenced server does not exist: ${match[1]}`)
})