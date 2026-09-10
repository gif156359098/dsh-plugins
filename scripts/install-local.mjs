#!/usr/bin/env node
// install-local.mjs — 从 dist-tgz/ 本地 tarball 安装全部插件（配合 pack-local.mjs）。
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
// 兼容性（踩过的坑，勿删）：
//   1. pnpm 11：ignoreWorkspaceRootCheck 只能写在 profile 的 pnpm-workspace.yaml
//      顶层（camelCase 键）；缺省时在 workspace 根 add 报 ERR_PNPM_ADDING_TO_ROOT。
//   2. store 不匹配：profile 既有 node_modules 链接在旧 store（.modules.yaml 的
//      storeDir），而 pnpm 实际使用的 store 可能被全局配置带偏（如沙箱残留
//      %LOCALAPPDATA%\pnpm\config\config.yaml 的 storeDir）→
//      ERR_PNPM_UNEXPECTED_STORE。实测 pnpm 11：npm_config_store_dir 环境变量
//      与 .npmrc 的 store-dir 均不生效，只有 pnpm-workspace.yaml 顶层 storeDir
//      有效——从 .modules.yaml 反推 store 根（dirname(v<major>)）写入 profile 的
//      pnpm-workspace.yaml，与既有链接同 store。新 profile（无 .modules.yaml）
//      不写，用 pnpm 默认。
//   3. 同版本 tarball 跳过：pnpm 对已安装的同 spec 本地 tarball 报
//      "Already up to date" 直接退出，内容不更新。add 前先删除该包在
//      node_modules 下的顶层目录（含壳包目录），强制 pnpm 重新解析链接——
//      版本号不变也能让改动生效（开发期频繁同步的核心）。
//   4. lockfile 与本地 tarball 的 integrity 冲突（ERR_PNPM_TARBALL_INTEGRITY）：
//      pnpm-lock.yaml 在 packages: 段为 file: 本地 tarball 记录
//      resolution.integrity（SHA512）。pack-local 重新打包后文件名/版本不变但
//      内容（SHA）变化，lockfile 里的旧 integrity 与磁盘 tarball 不一致 →
//      pnpm add/install 报 "Failed to verify the integrity … Wanted=lockfile 旧值,
//      Actual=磁盘新值"（pnpm 12.3.4 实测复现）。仅删 node_modules 包目录并不
//      触发 pnpm 重读磁盘 tarball（内容不更新）；每次安装前移除 lockfile 中
//      file: tarball 条目的 integrity（见 stripTarballIntegrity），pnpm 会重新
//      读取磁盘 tarball（reused 0 / downloaded N），内容保证最新且不再校验失败，
//      lockfile 的其余部分（registry 解析结果）原样保留。
//      壳包例外：alignShellIntegrity 把壳包 integrity 与磁盘 SHA 对齐写回——
//      未重建时 pnpm 以该 integrity 命中 store。注意 pnpm 在任何包更新时都会
//      对全图包 swap 目录，运行中的 dsh-desktop-shell.exe 被 Windows 锁定无法
//      替换（os error 32），此时请退出桌面壳后重跑（shellProcessRunning 检测
//      并提示，脚本不阻断其余流程，非 Windows / 壳已退出时无此限制）。
//
// 用法：
//   node scripts/install-local.mjs [--dry-run] [--profile <name>] [pkg...]
//     pkg...      只安装匹配的包（按 tarball 文件名或包名匹配，如 at-file 或 dsh-at-file）
//     --profile   目标 profile（默认 web）
//     --dry-run   只打印命令，不执行
//
// 生成 tarball：node scripts/pack-local.mjs
// 回退：dsh plugin --profile web remove <pkg>（逐个卸载）

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readdirSync, existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { discoverPackages } from './lib/package-discovery.mjs'

const USAGE = `用法:
  node scripts/install-local.mjs [--dry-run] [--profile <name>] [pkg...]

  pkg...      只安装匹配的包（按 tarball 文件名或包名匹配）
  --profile   目标 profile（默认 web）
  --dry-run   只打印命令，不执行

生成 tarball: node scripts/pack-local.mjs`

// 从 profile 的 node_modules/.modules.yaml 反推 pnpm store 根目录。
// .modules.yaml 是 pnpm 安装时写入的事实来源，其 storeDir 记录最终 store 路径
// （形如 <根>/v10，含版本子目录）；pnpm 的 npm_config_store_dir / --store-dir
// 期望的是 store 根（自动拼 v<major>），故取 dirname。返回正斜杠路径，
// 解析不到（全新 profile / 文件缺失）返回 undefined，调用方回退 pnpm 默认。
export function resolvePnpmStoreDir(profileDir) {
  const modulesYaml = join(profileDir, 'node_modules', '.modules.yaml')
  if (!existsSync(modulesYaml)) return undefined
  const text = readFileSync(modulesYaml, 'utf8')
  // pnpm 10 的 .modules.yaml 是 JSON（key 带引号）；老版本为宽松 YAML —— 两者都兼容
  let storeDir
  try {
    storeDir = JSON.parse(text).storeDir
  } catch {
    // lookbehind 防止匹配到 virtualStoreDir 里的 storeDir 子串
    const m = text.match(/(?<![\w])["']?storeDir["']?\s*:\s*(?:"([^"]*)"|(\S+))/)
    if (!m) return undefined
    if (m[1] !== undefined) {
      if (m[1].includes('\\\\')) {
        // JSON 风格转义（pnpm 10 写法：\\ -> \）
        try {
          storeDir = JSON.parse('"' + m[1] + '"')
        } catch {
          return undefined
        }
      } else {
        // 宽松 YAML 字面量（\ 后跟普通字符不是转义），原样使用
        storeDir = m[1]
      }
    } else {
      storeDir = m[2]
    }
  }
  if (typeof storeDir !== 'string' || storeDir === '') return undefined
  return dirname(storeDir).replace(/\\/g, '/')
}

// 扫描 packages/ 下各包目录，建立 tarball 文件名 -> 包信息的映射，
// 命名规则与 pack-local.mjs 一致：@scope/name -> scope-name-<version>.tgz。
// 用于 add 前定位 node_modules 里的顶层包目录（同版本重装保护）。
export function collectPackages(rootDir) {
  const out = new Map()
  for (const entry of readdirSync(join(rootDir, 'packages'), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    if (entry.name === 'node_modules' || entry.name === 'dist-tgz' || entry.name.startsWith('.'))
      continue
    const pkgJsonPath = join(rootDir, 'packages', entry.name, 'package.json')
    if (!existsSync(pkgJsonPath)) continue
    let pkgJson
    try {
      pkgJson = JSON.parse(readFileSync(pkgJsonPath, 'utf8'))
    } catch {
      continue
    }
    if (!pkgJson.name || !pkgJson.version) continue
    const flat = pkgJson.name.replace(/^@/, '').replace('/', '-')
    const scoped = pkgJson.name.startsWith('@')
    out.set(flat + '-' + pkgJson.version + '.tgz', {
      scope: scoped ? pkgJson.name.split('/')[0] : null,
      name: pkgJson.name.split('/').pop(),
    })
  }
  return out
}

// 定位某 tarball 在 profile node_modules 下的顶层包目录（可能不存在）。
export function profilePackageDir(profileDir, tarball, pkgByName) {
  const info = pkgByName.get(tarball)
  if (!info) return null
  return info.scope
    ? join(profileDir, 'node_modules', info.scope, info.name)
    : join(profileDir, 'node_modules', info.name)
}

/**
 * 从 dist-tgz 挑选安装目标。
 * 默认模式：排除壳 tarball 与退役包 tarball（dsh.retired 标记，按包名前缀匹配——
 * 退役包任意版本都不再安装）。显式 wanted 时按文件名包含匹配，命中退役包仅警告
 * 仍安装（用户意图优先）。
 * @param {string[]} tarballs - dist-tgz 下全部 .tgz 文件名。
 * @param {string[]} wanted - 显式指定的包名片段（可为空）。
 * @param {{ isShellTarball: (t: string) => boolean, retiredPrefixes: string[] }} ctx
 * @returns {{ targets: string[], warnings: string[] }}
 */
export function filterTargets(tarballs, wanted, { isShellTarball, retiredPrefixes }) {
  const isRetiredTarball = (t) => retiredPrefixes.some((pre) => t.startsWith(pre))
  const warnings = []
  if (wanted.length > 0) {
    for (const w of wanted) {
      const hit = tarballs.find((t) => !isShellTarball(t) && isRetiredTarball(t) && t.includes(w))
      if (hit) warnings.push(`install-local: 警告：${hit} 对应已退役包，仍按显式指定安装`)
    }
    return {
      targets: tarballs.filter((t) => !isShellTarball(t) && wanted.some((w) => t.includes(w))),
      warnings,
    }
  }
  for (const t of tarballs) {
    if (!isShellTarball(t) && isRetiredTarball(t))
      warnings.push(`install-local: 跳过退役包 tarball ${t}`)
  }
  return {
    targets: tarballs.filter((t) => !isShellTarball(t) && !isRetiredTarball(t)),
    warnings,
  }
}

// pnpm 11 兼容：确保 profile 的 pnpm-workspace.yaml 顶层声明
// ignoreWorkspaceRootCheck: true（camelCase 键）。pnpm 11 不再从 .npmrc 读取
// ignore-workspace-root-check（该键被列入 pnpm 的 excludedPnpmKeys），
// settings: 嵌套段也不生效；缺省时在 workspace 根执行 pnpm add 报
// ERR_PNPM_ADDING_TO_ROOT（profile 的 pnpm-workspace.yaml 由 dsh 生成，
// packages 含 "." 与 "packages/*" 两个 pattern）。行级幂等写入，
// 已有 false 则更新为 true，已就绪则跳过。
export function ensureRootAddSetting(wsPath, dryRun) {
  const key = 'ignoreWorkspaceRootCheck'
  const wanted = key + ': true'
  const read = () => (existsSync(wsPath) ? readFileSync(wsPath, 'utf8').split(/\r?\n/) : [])
  const cur = (lines) => lines.findIndex((l) => l.trim().startsWith(key + ':'))
  const apply = (lines) => {
    const idx = cur(lines)
    if (idx === -1) {
      // 顶层键，插在 overrides: 之前（保持 packages 段在顶部）
      const ovIdx = lines.findIndex((l) => l.trim() === 'overrides:')
      lines.splice(ovIdx === -1 ? lines.length : ovIdx, 0, wanted)
      return '添加'
    }
    if (lines[idx].trim() === wanted) return null
    const oldVal = lines[idx].trim()
    lines[idx] = wanted
    return '更新 ' + oldVal + ' -> true'
  }
  if (dryRun) {
    const msg = apply(read())
    if (msg) console.log('  [settings] 将' + msg + ': ' + wanted + ' -> ' + wsPath)
    else console.log('  [settings] 已就绪: ' + wanted)
    return
  }
  const lines = read()
  const msg = apply(lines)
  if (msg === null) {
    console.log('  [settings] 已就绪: ' + wanted)
    return
  }
  writeFileSync(
    wsPath,
    lines.filter((l, i) => !(l === '' && i === lines.length - 1)).join('\n') + '\n',
  )
  console.log('  [settings] ' + msg + ': ' + wanted)
  console.log('  -> ' + wsPath)
}

// store 对齐：在 profile 的 pnpm-workspace.yaml 顶层写 storeDir: <store根>。
// pnpm 11 实测（2026-08-25）：npm_config_store_dir 环境变量与 .npmrc 的 store-dir
// 均不生效（全局残留的 store-dir 配置反而覆盖默认），workspace yaml 顶层键是唯一
// 可靠位置。行级幂等写入，已有不同值则更新，已就绪则跳过。
export function ensureStoreDirSetting(wsPath, storeRoot, dryRun) {
  const key = 'storeDir'
  const wanted = key + ': ' + storeRoot
  const read = () => (existsSync(wsPath) ? readFileSync(wsPath, 'utf8').split(/\r?\n/) : [])
  const cur = (lines) => lines.findIndex((l) => l.trim().startsWith(key + ':'))
  const apply = (lines) => {
    const idx = cur(lines)
    if (idx === -1) {
      // 顶层键，插在 overrides: 之前（保持 packages 段在顶部）
      const ovIdx = lines.findIndex((l) => l.trim() === 'overrides:')
      lines.splice(ovIdx === -1 ? lines.length : ovIdx, 0, wanted)
      return '添加'
    }
    if (lines[idx].trim() === wanted) return null
    const oldVal = lines[idx].trim()
    lines[idx] = wanted
    return '更新 ' + oldVal + ' -> ' + storeRoot
  }
  if (dryRun) {
    const msg = apply(read())
    if (msg) console.log('  [store] 将' + msg + ': ' + wanted + ' -> ' + wsPath)
    else console.log('  [store] 已就绪: ' + wanted)
    return
  }
  const lines = read()
  const msg = apply(lines)
  if (msg === null) {
    console.log('  [store] 已就绪: ' + wanted)
    return
  }
  writeFileSync(
    wsPath,
    lines.filter((l, i) => !(l === '' && i === lines.length - 1)).join('\n') + '\n',
  )
  console.log('  [store] ' + msg + ': ' + wanted)
  console.log('  -> ' + wsPath)
}

// 移除 profile lockfile 中 file: tarball 条目的 integrity（防
// ERR_PNPM_TARBALL_INTEGRITY，见文件头注释第 4 条）。对每个
// resolution: {integrity: sha512-..., tarball: file:...} 行删除 integrity 字段，
// 只匹配 tarball: file: 的本地 tarball，不动 registry 包条目。pnpm 12 实测：
// integrity 缺失后每次 install/add 都重新读取磁盘 tarball（reused 0），
// 且不会把 integrity 写回 lockfile——内容始终取自磁盘最新 tarball。
// @param {string} profileDir - profile 目录。
// @param {boolean} dryRun - 只打印不写入。
// @returns {number} 移除的 integrity 数量。
export function stripTarballIntegrity(profileDir, dryRun) {
  const lockfilePath = join(profileDir, 'pnpm-lock.yaml')
  if (!existsSync(lockfilePath)) return 0
  const text = readFileSync(lockfilePath, 'utf8')
  const re = /resolution: \{integrity: [^,]+, (tarball: file:)/g
  const patched = text.replace(re, 'resolution: {$1')
  const count = (patched !== text ? text.match(re) : null)?.length ?? 0
  if (count === 0) return 0
  if (dryRun) {
    console.log(
      `  [lockfile] 将解除 ${count} 个 file: tarball 的 integrity 锁定 -> ${lockfilePath}`,
    )
  } else {
    writeFileSync(lockfilePath, patched)
    console.log(
      `  [lockfile] 已解除 ${count} 个 file: tarball 的 integrity（防 ERR_PNPM_TARBALL_INTEGRITY）`,
    )
  }
  return count
}

// 检测桌面壳进程（dsh-desktop-shell.exe）是否正在运行——Windows 下运行中的
// exe 被锁定，pnpm 无法 swap 壳包目录（os error 32 / EPERM），安装前给出提示。
export function shellProcessRunning() {
  if (process.platform !== 'win32') return false
  const res = spawnSync(
    'tasklist',
    ['/FI', 'IMAGENAME eq dsh-desktop-shell.exe', '/FO', 'CSV', '/NH'],
    { stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8' },
  )
  return res.status === 0 && /dsh-desktop-shell\.exe/i.test(res.stdout ?? '')
}

// 把壳包（dsh-desktop-shell-<platform>）的 integrity 与磁盘 tarball 的 sha512
// 对齐后写回 lockfile（含"无 integrity → 补齐"）。设计理由（pnpm 12 实测）：
//   - 避免 ERR_PNPM_TARBALL_INTEGRITY：integrity 始终等于磁盘 SHA，即使 pnpm
//     重读/校验壳 tarball（reused 或 downloaded）也不会 "Wanted vs Actual
//     不一致"；删掉壳包 integrity 反而让 pnpm 把它当新包对待。
//   - 壳包 tarball 未重建（SHA 未变）且带完整 integrity 时，pnpm 可命中
//     store 复用（实测 reused 1 / downloaded 7）。
//   注意（实测）：pnpm 增量更新时会对全图包执行 swap（含壳包目录），运行中的
//   dsh-desktop-shell.exe 被 Windows 锁定仍会报 os error 32——这不是 integrity
//   问题，须先退出桌面壳再重跑（shellProcessRunning 会提前提示）。
// pnpm 不会把缺失的 integrity 写回 lockfile，故每次安装前都执行本函数。
// @param {string} profileDir - profile 目录。
// @param {string} stageDir - dist-tgz 目录。
// @param {string} shellTarball - 壳 tarball 文件名。
// @param {boolean} dryRun - 只打印不写入。
// @returns {boolean} 是否发生了写回。
export function alignShellIntegrity(profileDir, stageDir, shellTarball, dryRun) {
  if (!shellTarball) return false
  const lockfilePath = join(profileDir, 'pnpm-lock.yaml')
  if (!existsSync(lockfilePath)) return false
  const lines = readFileSync(lockfilePath, 'utf8').split(/\r?\n/)
  // 按「壳包自己的 packages 条目 key」定位（key 形如
  //   '@gif156359098/dsh-desktop-shell-win32-x64@file:<tarball>':）。
  // 不能取「第一个含壳 tarball 路径的 resolution 行」——lockfile 里一旦另有条目
  // 也带着该 tarball 路径，就会把壳包 sha512 写到那个错误条目上（2026-09-10
  // 实测：@deepseek-ai/cosmokit@1.8.3 被写成壳包内容，pnpm 随即报
  // ERR_PNPM_RESOLUTION_SHAPE_MISMATCH，整个 profile 无法再安装）。
  const keyIdx = lines.findIndex(
    (line) => /^ {2}'?[^':]+@file:/.test(line) && line.includes(shellTarball),
  )
  if (keyIdx < 0) return false
  let resIdx = -1
  for (let i = keyIdx + 1; i < lines.length; i++) {
    if (/^ {2}\S/.test(lines[i])) break // 下一个条目开始
    if (/^\s+resolution: \{/.test(lines[i])) {
      resIdx = i
      break
    }
  }
  if (resIdx < 0) return false
  const resLine = lines[resIdx]
  let sha
  try {
    sha = createHash('sha512')
      .update(readFileSync(join(stageDir, shellTarball)))
      .digest('base64')
  } catch {
    return false
  }
  const rest = 'sha512-' + sha
  if (resLine.includes(rest)) return false // 已对齐
  const patchedLine = /sha512-[A-Za-z0-9+/=]+/.test(resLine)
    ? resLine.replace(/sha512-[A-Za-z0-9+/=]+/, rest) // 更新旧值
    : resLine.replace(/\{tarball: file:/, '{integrity: ' + rest + ', tarball: file:') // 补齐
  if (patchedLine === resLine) return false
  if (dryRun) {
    console.log(
      `  [lockfile] 将对齐壳包 integrity 到磁盘 sha512 -> ${lockfilePath}（${shellTarball}）`,
    )
  } else {
    const next = [...lines]
    next[resIdx] = patchedLine
    writeFileSync(lockfilePath, next.join('\n'))
    console.log(`  [lockfile] 壳包 integrity 已对齐磁盘 sha512（${shellTarball}）`)
  }
  return true
}

// 删除目录并打印清理日志。Windows 下目录若被运行中的进程占用（如桌面壳的
// dsh-desktop-shell.exe、dsh web 本体），rmSync 会抛 EPERM——容错为警告并
// 跳过，不中断整批安装（该包留待相关进程退出后重跑更新）。
function removeDirIfExists(dir, label) {
  if (!existsSync(dir)) return
  try {
    rmSync(dir, { recursive: true, force: true })
    console.log('  [清理] 已删除 ' + dir + '（' + label + '）')
  } catch (err) {
    console.warn(
      'install-local: 警告：无法删除 ' +
        dir +
        '（' +
        label +
        '）：' +
        err.code +
        ' —— 可能被运行中的进程占用（如 dsh web / 桌面壳），跳过本次删除；若该包内容未更新，退出相关进程后重试',
    )
  }
}

// 主流程只在作为脚本直接执行时运行（被 import 时不触发任何安装副作用）
const isMain =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()
if (isMain) {
  const args = process.argv.slice(2)
  const flags = { dryRun: false, profile: 'web' }
  const wanted = []
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === '--dry-run') flags.dryRun = true
    else if (arg === '--profile') flags.profile = args[++i]
    else if (arg === '--help' || arg === '-h') {
      console.log(USAGE)
      process.exit(0)
    } else wanted.push(arg)
  }

  const rootProbe = spawnSync('git', ['rev-parse', '--show-toplevel'], {
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  if (rootProbe.status !== 0 || !rootProbe.stdout) {
    console.error('install-local: 必须在 dsh-plugins git 仓库内运行')
    process.exit(1)
  }
  const ROOT = rootProbe.stdout.toString().trim()
  const stageDir = join(ROOT, 'dist-tgz')
  if (!existsSync(stageDir)) {
    console.error(`install-local: 未找到 ${stageDir}，先运行: pnpm pack:local`)
    process.exit(1)
  }

  // 发现 tarball：<scope>-<name>-<version>.tgz 或 <name>-<version>.tgz
  const tarballs = readdirSync(stageDir)
    .filter((f) => f.endsWith('.tgz'))
    .sort()
  if (tarballs.length === 0) {
    console.error(`install-local: ${stageDir} 下没有 tarball，先运行: pnpm pack:local`)
    process.exit(1)
  }

  // 壳 tarball 不直接安装：经 profile overrides 随 dsh-desktop 的 optionalDependencies 自动解析
  const isShellTarball = (t) => t.startsWith('gif156359098-dsh-desktop-shell-')
  // 退役包 tarball（dsh.retired 标记）：默认跳过任意版本；显式指定时警告仍装
  const retiredPrefixes = discoverPackages(ROOT)
    .filter((p) => p.retired)
    .map((p) => p.pkgJson.name.replace(/^@/, '').replace('/', '-') + '-')
  const { targets, warnings } = filterTargets(tarballs, wanted, {
    isShellTarball,
    retiredPrefixes,
  })
  for (const w of warnings) console.warn(w)
  if (targets.length === 0) {
    console.error(`install-local: 没有匹配的 tarball（已有: ${tarballs.join(', ')}）`)
    process.exit(1)
  }

  // ---- dsh-desktop 壳：profile overrides 重定向到本地壳 tarball ----
  const SHELL_PLATFORMS = { win32: 'win32-x64', darwin: 'darwin-universal', linux: 'linux-x64' }
  const shellPlatform = SHELL_PLATFORMS[process.platform]
  const shellName = '@gif156359098/dsh-desktop-shell-' + shellPlatform
  const needsShell = targets.some((t) => t.includes('dsh-desktop')) || wanted.length === 0
  // shellTarball 只要平台 tarball 存在就解析：单包安装时 pnpm 仍处理全图
  // importers（含壳），strip/align 必须始终覆盖壳包的 integrity。
  const shellTarball = shellPlatform
    ? tarballs.find((t) => t.startsWith('gif156359098-dsh-desktop-shell-' + shellPlatform))
    : undefined
  const profileDir = join(homedir(), '.dsh', 'profiles', flags.profile)
  const wsPath = join(profileDir, 'pnpm-workspace.yaml')
  if (needsShell && shellPlatform) {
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
            while (
              insertAt < lines.length &&
              (lines[insertAt].trim() === '' || /^\s+/.test(lines[insertAt]))
            )
              insertAt++
          }
          lines.splice(insertAt, 0, keyLine + ' ' + spec)
          console.log('  [overrides] 添加: ' + shellName + ' -> ' + spec)
          changed = true
        }
        if (changed) {
          writeFileSync(
            wsPath,
            lines.filter((l, i) => !(l === '' && i === lines.length - 1)).join('\n') + '\n',
          )
          console.log('  -> ' + wsPath)
        }
      }
    } else {
      console.warn(
        'install-local: 未找到本地壳 tarball（gif156359098-dsh-desktop-shell-' +
          shellPlatform +
          '-*.tgz）——' +
          '请先运行 pnpm pack:local（且已构建壳），否则 dsh-desktop 的壳会缺失',
      )
    }
  }

  // ---- pnpm 11 兼容：workspace 根 add 许可（与壳 overrides 无关，无条件执行）----
  // 不写该键时 pnpm add 在 profile（workspace 根）报 ERR_PNPM_ADDING_TO_ROOT
  ensureRootAddSetting(wsPath, flags.dryRun)

  // ---- store 对齐：与 profile 既有依赖链接同 store ----
  const storeRoot = resolvePnpmStoreDir(profileDir)
  if (storeRoot) {
    ensureStoreDirSetting(wsPath, storeRoot, flags.dryRun)
  } else if (existsSync(join(profileDir, 'node_modules'))) {
    console.warn(
      'install-local: 未能从 ' +
        join(profileDir, 'node_modules', '.modules.yaml') +
        ' 解析 storeDir —— 若 pnpm 报 ERR_PNPM_UNEXPECTED_STORE，请检查 pnpm 全局 store-dir 配置',
    )
  }

  // ---- lockfile integrity 解锁：防 ERR_PNPM_TARBALL_INTEGRITY ----
  // 必须先于第一次 dsh plugin add：lockfile 中 file: tarball 的旧 integrity
  // 与磁盘新 tarball 不一致时，pnpm 会直接失败（见 stripTarballIntegrity）。
  // 壳包单独对齐（见 alignShellIntegrity）：壳 tarball 未重建时保留完整
  // integrity，pnpm 复用 store 中的现有壳安装，桌面壳运行中（exe 被 Windows
  // 锁定，无法 swap 目录）其余包也能正常安装/更新。
  stripTarballIntegrity(profileDir, flags.dryRun)
  alignShellIntegrity(profileDir, stageDir, shellTarball, flags.dryRun)

  // ---- 桌面壳运行检测：提示性（不阻断）----
  // pnpm 在任何包需更新时都会对全图包执行 swap（含壳包目录），运行中的
  // dsh-desktop-shell.exe 被 Windows 锁定，swap 必然失败（os error 32）。
  if (!flags.dryRun && shellTarball && shellProcessRunning()) {
    console.warn(
      'install-local: 警告：检测到桌面壳进程 dsh-desktop-shell.exe 正在运行——' +
        'Windows 锁定其文件，pnpm 无法替换壳包目录，安装 dsh-desktop 时可能失败。' +
        '建议退出桌面壳后重新运行本脚本（其余插件更新会在重跑时一并生效）',
    )
  }

  // ---- 同版本重装保护：删旧包目录（含壳包目录），强制 pnpm 重新解析 ----
  const pkgByName = collectPackages(ROOT)
  if (needsShell && shellPlatform && shellTarball) {
    const shellPkgDir = join(
      profileDir,
      'node_modules',
      '@gif156359098',
      'dsh-desktop-shell-' + shellPlatform,
    )
    if (flags.dryRun) {
      console.log('  [清理] 将删除 ' + shellPkgDir + '（壳包同版本重装保护）')
    } else {
      removeDirIfExists(shellPkgDir, '壳包同版本重装保护')
    }
  }

  const onWin = process.platform === 'win32'
  console.log(`== 安装 ${targets.length} 个包到 profile "${flags.profile}" ==`)
  for (const tarball of targets) {
    const spec = join(stageDir, tarball)
    const pkgDir = profilePackageDir(profileDir, tarball, pkgByName)
    if (pkgDir && existsSync(pkgDir)) {
      if (flags.dryRun) {
        console.log('  [清理] 将删除 ' + pkgDir + '（同版本 tarball 重装保护）')
      } else {
        removeDirIfExists(pkgDir, '同版本 tarball 重装保护')
      }
    }
    const cmdArgs = ['plugin', '--profile', flags.profile, 'add', spec]
    if (flags.dryRun) {
      console.log(`  dsh ${cmdArgs.join(' ')}`)
      continue
    }
    const res = spawnSync('dsh', cmdArgs, { stdio: 'inherit', shell: onWin })
    if (res.status !== 0) {
      console.error(`install-local: ${tarball} 安装失败（dsh plugin add 退出码 ${res.status}）`)
      if (needsShell && shellPlatform) {
        console.error(
          'install-local: 提示：若上方 pnpm 错误为 "另一个程序正在使用此文件 / os error 32"，' +
            '是桌面壳 dsh-desktop-shell 正在运行——退出壳后重新运行本脚本即可（其余包会自动继续更新）',
        )
      }
      process.exit(1)
    }
    console.log(`  ✓ ${tarball}`)
  }

  console.log(
    `\n完成。验证: dsh plugin --profile ${flags.profile} ls  （或重启 dsh web 看插件生效）`,
  )
  console.log('卸载: dsh plugin --profile ' + flags.profile + ' remove <包名>（逐个）')
}
