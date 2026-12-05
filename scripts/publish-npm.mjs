#!/usr/bin/env node
// publish-npm.mjs — 把 packages/ 下可发布的插件包按依赖拓扑顺序发布到 npm。
//
// 为什么不直接 pnpm -r publish：
//   1. 需要拓扑顺序（内部包必须先发，否则依赖方装不到）；
//   2. 需要跳过「该版本已在 registry 上」的包（重复发布整批会中途失败）；
//   3. 需要在发布前断言 registry 是官方源、lib/ 已构建——这两条静默出错的代价最高。
//
// 用法：
//   node scripts/publish-npm.mjs [选项] [pkg...]
//     pkg...            只发布指定的包（目录名，如 dsh-turn-status）；默认全部
//     --dry-run         只展示将发布什么（调用 npm publish --dry-run，不写 registry）
//     --no-build        跳过发布前的 pnpm build
//     --otp <code>      2FA 一次性验证码（账号开了发布 2FA 时必传）
//     --tag <dist-tag>  发布到指定 dist-tag（默认 latest）
//     --registry <url>  覆盖 registry（默认强制 https://registry.npmjs.org）
//     --force           该版本已发布时仍然尝试（正常情况下会失败，仅供诊断）
//
// 前置：
//   npm login --registry=https://registry.npmjs.org
//   npm whoami   # 输出必须等于包名里的 scope（本仓库为 sb156359098）
//
// 发布后验证：
//   npm view @sb156359098/dsh-turn-status version --registry=https://registry.npmjs.org

import { spawnSync } from 'node:child_process'
import {
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  readdirSync,
  statSync,
  unlinkSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { discoverPackages, logRetiredSkip } from './lib/package-discovery.mjs'

const DEFAULT_REGISTRY = 'https://registry.npmjs.org'
const SELF_DIR = dirname(fileURLToPath(import.meta.url))
const ROOT = dirname(SELF_DIR)

const USAGE =
  '用法:\n' +
  '  node scripts/publish-npm.mjs [--dry-run] [--no-build] [--otp 123456] [--tag next]\n' +
  '                               [--registry <url>] [--force] [pkg...]\n' +
  '\n' +
  '  pkg...      只发布指定包（目录名，如 dsh-turn-status）；默认全部可发布包\n' +
  '  --dry-run   只打包预览，不写 registry\n' +
  '  --no-build  跳过发布前的 pnpm build\n' +
  '  --otp <码>  2FA 一次性验证码\n' +
  '  --tag       dist-tag，默认 latest\n' +
  '  --registry  覆盖 registry，默认 ' +
  DEFAULT_REGISTRY +
  '\n' +
  '  --force     版本已存在时仍尝试发布（通常会被 registry 拒绝）'

const flags = {
  dryRun: false,
  build: true,
  otp: null,
  tag: 'latest',
  registry: DEFAULT_REGISTRY,
  force: false,
}
const wanted = []
{
  const argv = process.argv.slice(2)
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') {
      console.log(USAGE)
      process.exit(0)
    } else if (arg === '--dry-run') flags.dryRun = true
    else if (arg === '--no-build') flags.build = false
    else if (arg === '--force') flags.force = true
    else if (arg === '--otp') flags.otp = argv[++i]
    else if (arg === '--tag') flags.tag = argv[++i]
    else if (arg === '--registry') flags.registry = argv[++i]
    else if (arg.startsWith('--otp=')) flags.otp = arg.slice(6)
    else if (arg.startsWith('--tag=')) flags.tag = arg.slice(6)
    else if (arg.startsWith('--registry=')) flags.registry = arg.slice(11)
    else if (arg.startsWith('-')) {
      console.error('publish-npm: 未知选项 ' + arg)
      console.error(USAGE)
      process.exit(1)
    } else wanted.push(arg)
  }
}

/**
 * Windows 上 npm / pnpm 是 .cmd 包装脚本：不带扩展名 spawnSync 报 ENOENT，
 * 带上 .cmd 又因为 Node 的 CVE-2024-27980 修复报 EINVAL（.bat/.cmd 必须经 shell）。
 * 故 Windows 走 shell: true + 引号转义，POSIX 直接 argv 数组。
 */
function shellQuote(value) {
  const text = String(value)
  return /[\s"&|<>^()]/.test(text) ? '"' + text.replace(/"/g, '\\"') + '"' : text
}

/**
 * 运行子进程并把 stdout 收进临时文件（本机沙箱禁止管道通信，与 publish-git.mjs 同款做法）。
 * @returns {{ status: number, stdout: string }}
 */
function run(command, args, opts = {}) {
  const { cwd = ROOT, silent = false } = opts
  const tmp = join(
    tmpdir(),
    'publish-npm-' + process.pid + '-' + Math.random().toString(36).slice(2) + '.out',
  )
  const fd = openSync(tmp, 'w')
  const useShell = process.platform === 'win32'
  const file = useShell ? [command, ...args].map(shellQuote).join(' ') : command
  let res
  try {
    res = spawnSync(file, useShell ? [] : args, {
      cwd,
      shell: useShell,
      stdio: ['ignore', fd, 'inherit'],
    })
  } finally {
    closeSync(fd)
  }
  if (res.error) throw res.error
  const stdout = existsSync(tmp) ? readFileSync(tmp, 'utf8') : ''
  try {
    unlinkSync(tmp)
  } catch {
    // 临时文件已被清理：忽略
  }
  if (!silent && stdout.trim()) console.log(stdout.trimEnd())
  return { status: res.status === null ? 1 : res.status, stdout: stdout.trim() }
}

/** 该版本是否已存在于 registry。 */
function isPublished(name, version) {
  const res = run('npm', ['view', name + '@' + version, 'version', '--registry', flags.registry], {
    silent: true,
  })
  return res.status === 0 && res.stdout.includes(version)
}

/** 当前 npm 登录身份（未登录返回 null）。 */
function npmWhoami() {
  const res = run('npm', ['whoami', '--registry', flags.registry], { silent: true })
  return res.status === 0 ? res.stdout : null
}

/** 断言 lib/ 已构建，且没有比产物更新的源文件。 */
function checkBuildOutput(pkg) {
  const libIndex = join(pkg.dir, 'lib', 'index.js')
  if (!existsSync(libIndex)) {
    return 'lib/index.js 不存在（先跑 pnpm build）'
  }
  const libTime = statSync(libIndex).mtimeMs
  const newer = []
  for (const entry of readdirSync(join(pkg.dir, 'src'), { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue
    const file = join(entry.parentPath, entry.name)
    if (statSync(file).mtimeMs > libTime) newer.push(file.slice(pkg.dir.length + 1))
  }
  if (newer.length > 0) {
    return (
      '以下源文件比 lib/index.js 新，产物可能过期（先跑 pnpm build）：' +
      newer.slice(0, 5).join(', ')
    )
  }
  return null
}

/**
 * 按包内依赖做拓扑排序：被依赖的包排前面。
 * 只考虑本次要发布的包之间的依赖，外部依赖不影响顺序。
 */
function topoSort(packages) {
  const names = new Set(packages.map((p) => p.pkgJson.name))
  const byName = new Map(packages.map((p) => [p.pkgJson.name, p]))
  const depsOf = (pkg) => {
    const deps = Object.keys(pkg.pkgJson.dependencies || {}).filter((d) => names.has(d))
    return deps.map((d) => byName.get(d))
  }
  const out = []
  const state = new Map() // name -> 'visiting' | 'done'
  const visit = (pkg) => {
    const s = state.get(pkg.pkgJson.name)
    if (s === 'done') return
    if (s === 'visiting') {
      console.error('publish-npm: 检测到循环依赖，涉及 ' + pkg.pkgJson.name)
      process.exit(1)
    }
    state.set(pkg.pkgJson.name, 'visiting')
    for (const dep of depsOf(pkg)) visit(dep)
    state.set(pkg.pkgJson.name, 'done')
    out.push(pkg)
  }
  for (const pkg of packages) visit(pkg)
  return out
}

// ---------- 1) 发现与筛选 ----------

const discovered = discoverPackages(ROOT)
const retired = discovered.filter((p) => p.retired)
for (const pkg of retired) logRetiredSkip(pkg, 'publish-npm: 跳过')

const privateOnes = discovered.filter((p) => !p.retired && p.pkgJson.private === true)
for (const pkg of privateOnes)
  console.log('  publish-npm: 跳过 ' + pkg.pkgJson.name + '（private: true）')

let candidates = discovered.filter((p) => !p.retired && p.pkgJson.private !== true)
if (candidates.length === 0) {
  console.error('publish-npm: 没有可发布的包')
  process.exit(1)
}

if (wanted.length > 0) {
  const valid = new Set(candidates.map((p) => p.name))
  const unknown = wanted.filter((w) => !valid.has(w))
  if (unknown.length > 0) {
    console.error('publish-npm: 未知或不可发布的包: ' + unknown.join(', '))
    console.error('  可发布: ' + [...valid].join(', '))
    process.exit(1)
  }
  candidates = candidates.filter((p) => wanted.includes(p.name))
}

const ordered = topoSort(candidates)

// ---------- 2) 环境断言 ----------

console.log('\npublish-npm: registry = ' + flags.registry + (flags.dryRun ? '（dry-run）' : ''))
if (!flags.registry.includes('registry.npmjs.org') && !flags.dryRun) {
  console.error('publish-npm: registry 不是官方源。镜像源（npmmirror 等）是只读的，发布必然失败。')
  console.error('  如需发布到私有源请显式传 --registry，并确认它支持 publish。')
  process.exit(1)
}

if (!flags.dryRun) {
  const who = npmWhoami()
  if (!who) {
    console.error('publish-npm: 未登录 npm。先执行：npm login --registry=' + flags.registry)
    process.exit(1)
  }
  console.log('publish-npm: npm 身份 = ' + who)
  const scopes = new Set(
    ordered.map((p) => (p.pkgJson.name.startsWith('@') ? p.pkgJson.name.split('/')[0] : null)),
  )
  for (const scope of scopes) {
    if (scope && scope.slice(1) !== who) {
      console.warn(
        'publish-npm: 提醒：包 scope ' +
          scope +
          ' 与当前 npm 用户名 @' +
          who +
          ' 不一致。只有当 ' +
          scope +
          ' 是你所属的组织时才能发布。',
      )
    }
  }
}

// ---------- 3) 构建 ----------

if (flags.build) {
  console.log('\npublish-npm: pnpm build …')
  const res = run('pnpm', ['build'], { silent: true })
  if (res.status !== 0) {
    console.error('publish-npm: 构建失败，终止发布')
    process.exit(1)
  }
  console.log('publish-npm: 构建完成')
} else {
  console.log('\npublish-npm: 已跳过构建（--no-build）')
}

// ---------- 4) 预检 ----------

console.log('\npublish-npm: 计划发布顺序：')
for (const pkg of ordered) console.log('  ' + pkg.pkgJson.name + '@' + pkg.pkgJson.version)

const blocked = []
for (const pkg of ordered) {
  const problem = checkBuildOutput(pkg)
  if (problem) blocked.push(pkg.pkgJson.name + '：' + problem)
}
if (blocked.length > 0) {
  console.error('\npublish-npm: 产物预检未通过：')
  for (const line of blocked) console.error('  - ' + line)
  process.exit(1)
}

// ---------- 5) 发布 ----------

const summary = []
let failed = 0

for (const pkg of ordered) {
  const { name, version } = pkg.pkgJson
  console.log('\n== ' + name + '@' + version + ' ==')

  if (!flags.force && isPublished(name, version)) {
    console.log('  已存在于 registry，跳过（改版本号后重发）')
    summary.push({ name, version, result: 'skipped (已发布)' })
    continue
  }

  const args = ['publish', '--access', 'public', '--tag', flags.tag, '--registry', flags.registry]
  if (flags.dryRun) args.push('--dry-run')
  if (flags.otp) args.push('--otp', flags.otp)

  // 在包目录里发布：tarball 内容由该包 package.json 的 files 决定
  const res = run('npm', args, { cwd: pkg.dir, silent: false })

  if (res.status !== 0) {
    console.error('  ✗ 发布失败（exit ' + res.status + '）。后续包按依赖顺序可能依赖它，已停止。')
    summary.push({ name, version, result: 'failed' })
    failed += 1
    break
  }
  console.log('  ✓ ' + (flags.dryRun ? 'dry-run 通过' : '已发布'))
  summary.push({ name, version, result: flags.dryRun ? 'dry-run ok' : 'published' })
}

// ---------- 6) 收尾 ----------

console.log('\n========== 汇总 ==========')
for (const row of summary)
  console.log('  ' + row.result.padEnd(20) + ' ' + row.name + '@' + row.version)

if (failed > 0) process.exit(1)

if (!flags.dryRun && summary.length > 0) {
  console.log('\n验证（任选一个）：')
  const first = ordered[0]
  console.log('  npm view ' + first.pkgJson.name + ' version --registry=' + flags.registry)
  console.log('  dsh plugin --profile web add ' + first.pkgJson.name)
}
