#!/usr/bin/env node
/**
 * Ghost Completion — one-step installer.
 *
 * Designed to be read by an AI agent OR run by a human:
 *   npx -y github:cyc-uxt/dsh-ghost-completion-modular -- --target dsh --profile desktop --apply
 *
 * Default is a DRY RUN: it prints a numbered plan with copy-paste commands and
 * success criteria. Nothing on disk changes until `--apply` is passed, and even
 * then only the DSH target writes anything (copy + `dsh plugin add`).
 *
 * Zero dependencies. Works from a git checkout or from an npx cache directory.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const SOURCE_DIR = path.resolve(HERE, '..')
const PKG = JSON.parse(readFileSync(path.join(SOURCE_DIR, 'package.json'), 'utf8'))

const RUNTIME_FILES = [
  'package.json',
  'dsh.plugin.json',
  'cordis.patch.yml',
  'LICENSE',
  'THIRD_PARTY_NOTICES.md',
  'README.md',
  'assets',
  'packs',
  'locale',
  'src',
  'adapters',
]

const TARGETS = ['dsh', 'mcp', 'vscode', 'opencode', 'all']

export function parseArgs(argv) {
  const options = { target: 'dsh', profile: '', dir: '', apply: false, help: false, json: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--apply') options.apply = true
    else if (arg === '--json') options.json = true
    else if (arg === '--help' || arg === '-h') options.help = true
    else if (arg === '--target') options.target = String(argv[++i] ?? '')
    else if (arg === '--profile') options.profile = String(argv[++i] ?? '')
    else if (arg === '--dir') options.dir = String(argv[++i] ?? '')
    else if (arg.startsWith('--target=')) options.target = arg.slice('--target='.length)
    else if (arg.startsWith('--profile=')) options.profile = arg.slice('--profile='.length)
    else if (arg.startsWith('--dir=')) options.dir = arg.slice('--dir='.length)
  }
  return options
}

function commandExists(command) {
  const probe = process.platform === 'win32' ? 'where' : 'which'
  const result = spawnSync(probe, [command], { stdio: 'ignore' })
  return result.status === 0
}

function listProfiles() {
  const base = path.join(os.homedir(), '.dsh', 'profiles')
  if (!existsSync(base)) return []
  try {
    return readdirSync(base).filter((name) => {
      try { return statSync(path.join(base, name)).isDirectory() } catch (error) { return false }
    })
  } catch (error) {
    return []
  }
}

function resolveProfile(options) {
  if (options.profile !== '') return options.profile
  const profiles = listProfiles()
  return profiles.length === 1 ? profiles[0] : ''
}

function resolveDir(options) {
  return options.dir !== '' ? path.resolve(options.dir) : path.join(os.homedir(), '.dsh', 'plugins', 'ghost-completion')
}

/** Build the numbered plan. Pure: no filesystem writes, no process spawns. */
export function buildPlan(options) {
  const profile = resolveProfile(options)
  const dir = resolveDir(options)
  const targets = options.target === 'all' ? ['dsh', 'mcp', 'vscode', 'opencode'] : [options.target]
  const steps = []
  const warnings = []

  if (targets.includes('dsh')) {
    const installed = existsSync(path.join(dir, 'package.json'))
    steps.push({
      title: `安装文件到 ${dir}`,
      command: installed ? null : `cp -r "${SOURCE_DIR}" "${dir}"`,
      detail: installed ? '目标目录已存在插件包，跳过复制' : '复制运行时文件（src / assets / packs / adapters / 清单）',
      apply: true,
    })
    if (profile === '') {
      const profiles = listProfiles()
      warnings.push(profiles.length === 0
        ? '没有找到 DSH profile（~/.dsh/profiles 为空）：先启动一次 DSH，或手动传 --profile <名字>'
        : `检测到多个 profile（${profiles.join(', ')}），请用 --profile 指定一个`)
    }
    const hasCli = commandExists('dsh')
    const hasPnpm = commandExists('pnpm')
    const profileDir = profile === '' ? '' : path.join(os.homedir(), '.dsh', 'profiles', profile)
    const canLink = !hasCli && hasPnpm && profileDir !== '' && existsSync(path.join(profileDir, 'package.json'))
    steps.push({
      title: '在 DSH 里注册插件',
      command: hasCli
        ? (profile === '' ? 'dsh plugin --profile <profile> add "' + dir + '"' : `dsh plugin --profile ${profile} add "${dir}"`)
        : (canLink ? `pnpm --dir "${profileDir}" add "link:${dir}"` : (profile === '' ? 'dsh plugin --profile <profile> add "<dir>"' : `dsh plugin --profile ${profile} add "${dir}"`)),
      detail: hasCli
        ? '检测到 dsh CLI，直接注册'
        : (canLink
          ? `没找到 dsh CLI：改用 pnpm link 写进 profile（${profileDir}），执行前会先备份 package.json`
          : '没找到 dsh CLI 也没有 pnpm：手动把插件加进 profile 的 package.json 依赖与 dsh.profile.bundles'),
      apply: hasCli || canLink,
    })
    steps.push({
      title: '重启 DSH 并验证',
      command: `curl -s http://127.0.0.1:<DSH端口>/dsh-ghost-completion/api/health`,
      detail: '返回 {"ok":true,...} 且 nouns=208、constraints=389、commands=38 即安装成功',
      apply: false,
    })
  }

  /* 只装其它端时，用当前这份文件的位置；装了 DSH 才用稳定的目标目录。 */
  const baseDir = targets.includes('dsh') ? dir : SOURCE_DIR
  if (!targets.includes('dsh') && baseDir.includes('_npx')) {
    warnings.push('当前从 npx 缓存运行：缓存清理后这里的路径会失效。建议先 --target dsh --apply 装到稳定目录，或 git clone 后使用。')
  }
  if (targets.includes('mcp')) {
    steps.push({
      title: '接入 MCP（Claude Code / Codex / OpenCode 通用）',
      command: `node "${path.join(baseDir, 'adapters', 'mcp', 'server.mjs')}"`,
      detail: 'stdio 传输；三种客户端的配置片段见 adapters/mcp/README.md',
      apply: false,
    })
  }
  if (targets.includes('vscode')) {
    steps.push({
      title: 'VS Code 扩展',
      command: `code --extensionDevelopmentPath="${path.join(baseDir, 'adapters', 'vscode')}"`,
      detail: '或在 VS Code 里打开该目录按 F5 运行扩展宿主',
      apply: false,
    })
  }
  if (targets.includes('opencode')) {
    steps.push({
      title: 'OpenCode 插件',
      command: `在 opencode.json 的 plugins 数组加入 "${path.join(baseDir, 'adapters', 'opencode')}"`,
      detail: '插件会自动挂载 MCP 并注册 /ghost 命令',
      apply: false,
    })
  }

  return { version: PKG.version, source: SOURCE_DIR, dir, profile, targets, steps, warnings }
}

function copyTree(from, to) {
  const stats = statSync(from)
  if (stats.isFile()) {
    mkdirSync(path.dirname(to), { recursive: true })
    copyFileSync(from, to)
    return
  }
  mkdirSync(to, { recursive: true })
  for (const name of readdirSync(from)) {
    copyTree(path.join(from, name), path.join(to, name))
  }
}

function copyRuntimeFiles(from, to) {
  mkdirSync(to, { recursive: true })
  for (const entry of RUNTIME_FILES) {
    const source = path.join(from, entry)
    if (!existsSync(source)) continue
    copyTree(source, path.join(to, entry))
  }
}

function applyPlan(plan) {
  const log = []
  for (const step of plan.steps) {
    if (step.apply !== true || step.command === null) continue
    if (step.title.startsWith('安装文件')) {
      if (path.resolve(plan.source) === path.resolve(plan.dir)) {
        log.push(`跳过复制：已经在 ${plan.dir}`)
        continue
      }
      copyRuntimeFiles(plan.source, plan.dir)
      log.push(`已复制运行时文件到 ${plan.dir}`)
      continue
    }
    if (step.title.startsWith('在 DSH 里注册')) {
      if (plan.profile === '') {
        log.push('跳过注册：没有指定 profile')
        continue
      }
      const profileDir = path.join(os.homedir(), '.dsh', 'profiles', plan.profile)
      const hasCli = commandExists('dsh')
      if (hasCli) {
        const result = spawnSync('dsh', ['plugin', '--profile', plan.profile, 'add', plan.dir], { stdio: 'inherit', shell: process.platform === 'win32' })
        log.push(result.status === 0 ? `已注册到 profile ${plan.profile}` : `注册失败（退出码 ${result.status}）：请手动执行上面的命令`)
        continue
      }
      const manifest = path.join(profileDir, 'package.json')
      if (!existsSync(manifest)) {
        log.push('跳过注册：profile 目录里没有 package.json')
        continue
      }
      const backup = path.join(profileDir, 'package.json.bak-ghost-' + Date.now())
      copyFileSync(manifest, backup)
      const result = spawnSync('pnpm', ['--dir', profileDir, 'add', 'link:' + plan.dir], { stdio: 'inherit', shell: process.platform === 'win32' })
      log.push(result.status === 0
        ? `已用 pnpm link 注册到 ${profileDir}（备份：${path.basename(backup)}）`
        : `pnpm 注册失败（退出码 ${result.status}）；package.json 备份在 ${path.basename(backup)}`)
    }
  }
  return log
}

function render(plan) {
  const lines = []
  lines.push(`Ghost Completion v${plan.version} · 安装计划`)
  lines.push(`源目录 : ${plan.source}`)
  if (plan.targets.includes('dsh')) lines.push(`目标目录: ${plan.dir}${plan.profile !== '' ? `（profile: ${plan.profile}）` : ''}`)
  lines.push('')
  plan.steps.forEach((step, index) => {
    lines.push(`${index + 1}. ${step.title}`)
    if (step.command !== null) lines.push(`   $ ${step.command}`)
    lines.push(`   → ${step.detail}`)
  })
  if (plan.warnings.length > 0) {
    lines.push('')
    lines.push('注意：')
    for (const warning of plan.warnings) lines.push(`  ⚠ ${warning}`)
  }
  lines.push('')
  lines.push('以上是 dry-run，没有改动任何文件。确认无误后加 --apply 执行带 $ 的步骤。')
  return lines.join('\n')
}

const invokedDirectly = process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (invokedDirectly) {
  const options = parseArgs(process.argv.slice(2))
  if (options.help || !TARGETS.includes(options.target)) {
    console.log(`用法: node scripts/install.mjs [--target ${TARGETS.join('|')}] [--profile <名字>] [--dir <路径>] [--apply] [--json]

默认 dry-run：打印编号步骤与验证方法，不写盘。
--apply 只执行 DSH 目标里「复制文件 / dsh plugin add」两步。`)
    process.exit(options.help ? 0 : 2)
  }
  const plan = buildPlan(options)
  if (options.json) {
    console.log(JSON.stringify(plan, null, 2))
    process.exit(0)
  }
  console.log(render(plan))
  if (options.apply) {
    console.log('')
    console.log('执行结果：')
    for (const line of applyPlan(plan)) console.log(`  · ${line}`)
    console.log('')
    console.log('下一步：重启 DSH，然后访问 /dsh-ghost-completion/api/health 验证。')
  }
}
