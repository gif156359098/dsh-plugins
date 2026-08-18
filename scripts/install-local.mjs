#!/usr/bin/env node
// install-local.mjs — 从 dist-tgz/ 本地 tarball 安装全部插件（路线 A 的一键安装）。
//
// 背景：dsh plugin add 是 pnpm 转发器，pnpm 支持直接以本地 .tgz 绝对路径安装；
// 安装后 dsh 自动把声明 dsh.bundle 的依赖 reconcile 进 profile 的 bundles 层。
// 本脚本对 dist-tgz/ 里每个 <name>-<version>.tgz 执行：
//   dsh plugin --profile web add "<绝对路径>\<tarball>"
//
// dsh-desktop 的壳（dsh-desktop-shell-<platform>）是版本化 optionalDependencies
// （npm 上架形态）。本地安装时本脚本先在 profile 的 pnpm-workspace.yaml 写入
// overrides，把该 spec 重定向到 dist-tgz 的本地壳 tarball——这样
// "dsh plugin add dsh-desktop" 一条命令自动把壳装进来，与 npm 行为一致。
//
// 用法：
//   node scripts/install-local.mjs [--dry-run] [--profile <name>] [pkg...]
//     pkg...      只安装匹配的包（按 tarball 文件名或包名匹配，如 at-file 或 dsh-at-file）
//     --profile   目标 profile（默认 web）
//     --dry-run   只打印命令，不执行
//
// 生成 tarball：node scripts/publish-local.mjs --pack-only
// 回退：dsh plugin --profile web remove <pkg>（逐个卸载）

import { spawnSync } from 'node:child_process'
import { readdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

const USAGE = `用法:
  node scripts/install-local.mjs [--dry-run] [--profile <name>] [pkg...]

  pkg...      只安装匹配的包（按 tarball 文件名或包名匹配）
  --profile   目标 profile（默认 web）
  --dry-run   只打印命令，不执行

生成 tarball: node scripts/publish-local.mjs --pack-only`

const args = process.argv.slice(2)
const flags = { dryRun: false, profile: 'web' }
const wanted = []
for (let i = 0; i < args.length; i++) {
  const arg = args[i]
  if (arg === '--dry-run') flags.dryRun = true
  else if (arg === '--profile') flags.profile = args[++i]
  else if (arg === '--help' || arg === '-h') { console.log(USAGE); process.exit(0) }
  else wanted.push(arg)
}

const rootProbe = spawnSync('git', ['rev-parse', '--show-toplevel'], { stdio: ['ignore', 'pipe', 'ignore'] })
if (rootProbe.status !== 0 || !rootProbe.stdout) {
  console.error('install-local: 必须在 dsh-plugins git 仓库内运行')
  process.exit(1)
}
const ROOT = rootProbe.stdout.toString().trim()
const stageDir = join(ROOT, 'dist-tgz')
if (!existsSync(stageDir)) {
  console.error(`install-local: 未找到 ${stageDir}，先运行: node scripts/publish-local.mjs --pack-only`)
  process.exit(1)
}

// 发现 tarball：<scope>-<name>-<version>.tgz 或 <name>-<version>.tgz
const tarballs = readdirSync(stageDir)
  .filter((f) => f.endsWith('.tgz'))
  .sort()
if (tarballs.length === 0) {
  console.error(`install-local: ${stageDir} 下没有 tarball，先运行: node scripts/publish-local.mjs --pack-only`)
  process.exit(1)
}

// 壳 tarball 不直接安装：经 profile overrides 随 dsh-desktop 的 optionalDependencies 自动解析
const isShellTarball = (t) => t.startsWith('gif156359098-dsh-desktop-shell-')
const targets = wanted.length > 0
  ? tarballs.filter((t) => !isShellTarball(t) && wanted.some((w) => t.includes(w)))
  : tarballs.filter((t) => !isShellTarball(t))
if (targets.length === 0) {
  console.error(`install-local: 没有匹配的 tarball（已有: ${tarballs.join(', ')}）`)
  process.exit(1)
}

// ---- dsh-desktop 壳：profile overrides 重定向到本地壳 tarball ----
const SHELL_PLATFORMS = { win32: 'win32-x64', darwin: 'darwin-universal', linux: 'linux-x64' }
const shellPlatform = SHELL_PLATFORMS[process.platform]
const shellName = '@gif156359098/dsh-desktop-shell-' + shellPlatform
const needsShell = targets.some((t) => t.includes('dsh-desktop')) || wanted.length === 0
const shellTarball = needsShell && shellPlatform
  ? tarballs.find((t) => t.startsWith('gif156359098-dsh-desktop-shell-' + shellPlatform))
  : undefined
if (needsShell && shellPlatform) {
  const wsPath = join(homedir(), '.dsh', 'profiles', flags.profile, 'pnpm-workspace.yaml')
  if (shellTarball) {
    const spec = 'file:' + join(stageDir, shellTarball).replace(/\\/g, '/')
    if (flags.dryRun) {
      console.log('  [overrides] ' + shellName + ': ' + spec + '  -> ' + wsPath)
    } else {
      const existing = existsSync(wsPath) ? readFileSync(wsPath, 'utf8').split(/\r?\n/) : []
      const lines = [...existing]
      const ovIdx = lines.findIndex((l) => l.trim() === 'overrides:')
      const keyLine = '  "' + shellName + '":'
      const cur = lines.findIndex((l) => l.startsWith(keyLine))
      let changed = false
      if (cur !== -1) {
        if (lines[cur] !== keyLine + ' ' + spec) {
          console.log('  [overrides] 更新: ' + lines[cur].trim() + ' -> ' + spec)
          lines[cur] = keyLine + ' ' + spec
          changed = true
        } else {
          console.log('  [overrides] 已就绪: ' + shellName + ' -> ' + spec)
        }
      } else {
        let insertAt
        if (ovIdx === -1) {
          lines.push('')
          lines.push('overrides:')
          insertAt = lines.length
        } else {
          insertAt = ovIdx + 1
          while (insertAt < lines.length && (lines[insertAt].trim() === '' || /^\s+/.test(lines[insertAt]))) insertAt++
        }
        lines.splice(insertAt, 0, keyLine + ' ' + spec)
        console.log('  [overrides] 添加: ' + shellName + ' -> ' + spec)
        changed = true
      }
      if (changed) {
        writeFileSync(wsPath, lines.filter((l, i) => !(l === '' && i === lines.length - 1)).join('\n') + '\n')
        console.log('  -> ' + wsPath)
      }
    }
  } else {
    console.warn('install-local: 未找到本地壳 tarball（gif156359098-dsh-desktop-shell-' + shellPlatform + '-*.tgz）——' +
      '请先运行 node scripts/publish-local.mjs --pack-only（且已构建壳），否则 dsh-desktop 的壳会缺失')
  }
}
const onWin = process.platform === 'win32'
console.log(`== 安装 ${targets.length} 个包到 profile "${flags.profile}" ==`)
for (const tarball of targets) {
  const spec = join(stageDir, tarball)
  const cmdArgs = ['plugin', '--profile', flags.profile, 'add', spec]
  if (flags.dryRun) {
    console.log(`  dsh ${cmdArgs.join(' ')}`)
    continue
  }
  const res = spawnSync('dsh', cmdArgs, { stdio: 'inherit', shell: onWin })
  if (res.status !== 0) {
    console.error(`install-local: ${tarball} 安装失败（dsh plugin add 退出码 ${res.status}）`)
    process.exit(1)
  }
  console.log(`  ✓ ${tarball}`)
}

console.log(`\n完成。验证: dsh plugin --profile ${flags.profile} ls  （或重启 dsh web 看插件生效）`)
console.log('卸载: dsh plugin --profile ' + flags.profile + ' remove <包名>（逐个）')
