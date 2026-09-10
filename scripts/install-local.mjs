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
//   4. lockfile 里的本地 tarball 条目（pnpm 12 写回错位，全流程最凶的坑）：
//      pack-local 重新打包后文件名/版本不变、内容（SHA512）变化，lockfile 中
//      file: 条目的 integrity 随即过期。只要 pnpm 需要「重新解析其中部分条目」，
//      它写回 lockfile 时就会错位——把新解析条目的内容写到别的条目的行区间上
//      （2026-09-10 隔离目录复现：@deepseek-ai/cosmokit@1.8.3 被壳包条目整体
//      覆盖，pnpm 报 ERR_PNPM_RESOLUTION_SHAPE_MISMATCH，此后整个 profile 装不动）。
//      实测三种 integrity 处理全部踩坑：删 integrity → pnpm add 失败；对齐成磁盘
//      新 SHA → add / install / --frozen-lockfile 全失败；保留旧值 → 不报错但 pnpm
//      复用 store 里的旧内容，插件内容不更新。故改为「整条摘除」：安装前把 lockfile
//      中指向 dist-tgz 的依赖引用与包条目全部删掉（见 detachStagedTarballs），pnpm
//      视其为待解析的新依赖并走完整解析路径——内容取自磁盘最新 tarball、integrity
//      正确、registry 解析结果原样保留（无版本漂移）、壳包经 overrides 照常解析。
//      另注意 pnpm 在任何包更新时都会对全图包 swap 目录，运行中的
//      dsh-desktop-shell.exe 被 Windows 锁定无法替换（os error 32），此时请退出
//      桌面壳后重跑（shellProcessRunning 检测并提示，脚本不阻断其余流程，
//      非 Windows / 壳已退出时无此限制）。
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
import { readdirSync, existsSync, readFileSync, writeFileSync, rmSync, renameSync } from 'node:fs'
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

// 从 profile lockfile 中「整条摘除」指向 dist-tgz 的本地 tarball 依赖：
//   ① importers 段的依赖引用（key / specifier / version 三行）；
//   ② packages 段与 snapshots 段中 key 含 '@file:<dist-tgz>/…' 的条目。
// 为什么必须整条摘除（2026-09-10 实测，隔离目录逐个复现）：pnpm 12.3.4 在
// 「部分条目需要重新解析」时写回 lockfile 会错位——把新解析条目的内容写到
// 其他条目的行区间上。三种曾用过的 integrity 处理全部踩坑：
//   · 删掉 file: 条目的 integrity（想逼 pnpm 重读磁盘 tarball）→ pnpm add 失败；
//   · 把 integrity 对齐成磁盘新 SHA → pnpm add / install / --frozen-lockfile
//     全部失败；
//   · 保留旧 integrity（stale）→ 不报错，但 pnpm 直接复用 store 里的旧内容，
//     插件内容不更新（当初剥离 integrity 的动机仍然成立）。
// 失败现场：'@deepseek-ai/cosmokit@1.8.3' 的条目被壳包内容整体覆盖（resolution
// 变成 {integrity: <壳 SHA>, tarball: file:…壳.tgz}，version/cpu/os 也变成壳包的），
// 壳包自己的条目消失，pnpm 随即报 ERR_PNPM_RESOLUTION_SHAPE_MISMATCH
// （"a registry-style dependency path is backed by a non-registry resolution"），
// 此后整个 profile 都装不动（该错误与脚本是否跑过无关，pnpm 自己就能写坏）。
// 反过来：把这些本地 tarball 依赖整条摘除后，pnpm 视其为「待解析的新依赖」并
// 走完整解析路径——读磁盘 tarball、写入正确 integrity、内容更新（实测用重打包
// 标记验证），同时 registry 条目的解析结果原样保留（无版本漂移），壳包经
// pnpm-workspace.yaml 的 overrides 照常解析到本地壳 tarball。
// 只处理路径位于 stageDir（dist-tgz）下的条目：用户自己的其他 file: 依赖
// （本地源码 link / 别的 tarball）保持原样不动。
// @param {string} profileDir - profile 目录。
// @param {string} stageDir - dist-tgz 目录（绝对路径）。
// @param {boolean} dryRun - 只打印不写入。
// @returns {{ importers: number, entries: number }} 摘除的引用数与条目数。
export function detachStagedTarballs(profileDir, stageDir, dryRun) {
  const lockfilePath = join(profileDir, 'pnpm-lock.yaml')
  const none = { importers: 0, entries: 0 }
  if (!existsSync(lockfilePath)) return none
  const prefix = 'file:' + stageDir.replace(/\\/g, '/') + '/'
  const lines = readFileSync(lockfilePath, 'utf8').split(/\r?\n/)
  const kept = []
  let section = ''
  let importers = 0
  let entries = 0
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (/^\S/.test(line)) section = line.trim() // 段头：packages: / snapshots: / importers: …
    // ① importers 段的依赖引用：缩进 6 的 key 行 + specifier / version 两行
    if (
      section === 'importers:' &&
      /^ {6}\S/.test(line) &&
      /^ {8}specifier:/.test(lines[i + 1] ?? '') &&
      (lines[i + 1] ?? '').includes(prefix)
    ) {
      i += 2
      importers += 1
      continue
    }
    // ② packages / snapshots 段中指向 dist-tgz 的本地 tarball 条目
    if (
      (section === 'packages:' || section === 'snapshots:') &&
      /^ {2}\S/.test(line) &&
      line.includes(prefix)
    ) {
      let j = i + 1
      while (j < lines.length && !/^ {2}\S/.test(lines[j])) j++
      i = j - 1 // 连带该条目的所有子行一起摘除
      entries += 1
      continue
    }
    kept.push(line)
  }
  if (importers === 0 && entries === 0) return none
  if (dryRun) {
    console.log(
      `  [lockfile] 将摘除 ${importers} 个本地 tarball 依赖引用 + ${entries} 个包条目（pnpm 重新解析）`,
    )
  } else {
    writeFileSync(lockfilePath, kept.join('\n'))
    console.log(
      `  [lockfile] 已摘除 ${importers} 个本地 tarball 依赖引用 + ${entries} 个包条目（pnpm 重新解析，防 ERR_PNPM_RESOLUTION_SHAPE_MISMATCH）`,
    )
  }
  return { importers, entries }
}

// 自愈：pnpm 12 的写回错位会把新解析条目的内容覆盖到 registry 风格条目上（见
// detachStagedTarballs 注释）。被写坏的 lockfile 再也装不动任何包
// （ERR_PNPM_RESOLUTION_SHAPE_MISMATCH），且 pnpm 自己不会自愈。
// 判据：packages 段中 key 不含 '@file:' 的条目却带着 tarball: file: 的 resolution
// ——合法的本地 tarball 条目 key 一定含 '@file:'（形如 name@file:F:/…），不会误判。
// 处理：备份为 pnpm-lock.yaml.corrupt-<时间戳> 后删除，让 pnpm 从零重新解析
// （实测无 lockfile 时 pnpm add 正常；profile 的 specifier 为精确版本，无漂移）。
// @param {string} profileDir - profile 目录。
// @param {boolean} dryRun - 只打印不写入。
// @returns {boolean} 是否检测到损坏并处理。
export function repairBrokenLockfile(profileDir, dryRun) {
  const lockfilePath = join(profileDir, 'pnpm-lock.yaml')
  if (!existsSync(lockfilePath)) return false
  const lines = readFileSync(lockfilePath, 'utf8').split(/\r?\n/)
  let section = ''
  let broken = false
  for (let i = 0; i < lines.length && !broken; i++) {
    const line = lines[i]
    if (/^\S/.test(line)) section = line.trim()
    if (section !== 'packages:' || !/^ {2}\S/.test(line)) continue
    // 非 registry 风格 key（file: / link: / https: / git+）跳过
    if (/@(file|link|https?|git\+)/.test(line)) continue
    for (let j = i + 1; j < lines.length && !/^ {2}\S/.test(lines[j]); j++) {
      if (/tarball: file:/.test(lines[j])) {
        broken = true
        break
      }
    }
  }
  if (!broken) return false
  const backup = lockfilePath + '.corrupt-' + new Date().toISOString().replace(/[:.]/g, '-')
  if (dryRun) {
    console.log('  [lockfile] 将删除已损坏的 lockfile 并备份为 ' + backup + '（pnpm 写回错位）')
    return true
  }
  renameSync(lockfilePath, backup)
  console.warn(
    'install-local: 警告：profile lockfile 已被 pnpm 写坏（registry 条目被非 registry 解析覆盖，' +
      '继续安装必报 ERR_PNPM_RESOLUTION_SHAPE_MISMATCH）——已备份为 ' +
      backup +
      '，本轮 registry 依赖将重新解析',
  )
  return true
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

  // ---- lockfile 自愈 + 摘除本地 tarball 依赖：防 pnpm 写回错位 ----
  // 自愈先行：若上次已被 pnpm 写坏（registry 条目被 file: 解析覆盖），整份删除重建，
  // 否则后续 pnpm 命令必报 ERR_PNPM_RESOLUTION_SHAPE_MISMATCH（见 repairBrokenLockfile）。
  // 摘除次之，且必须先于第一次 dsh plugin add：保留这些条目、或只改它们的 integrity，
  // 都会让 pnpm 在「部分重写 lockfile」时写坏别的条目（见 detachStagedTarballs）；
  // 整条摘除后 pnpm 重新解析它们：内容取磁盘最新 tarball，registry 条目不动。
  repairBrokenLockfile(profileDir, flags.dryRun)
  detachStagedTarballs(profileDir, stageDir, flags.dryRun)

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
