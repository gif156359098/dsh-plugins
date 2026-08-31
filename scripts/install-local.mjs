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
  const shellTarball =
    needsShell && shellPlatform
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
    } else if (existsSync(shellPkgDir)) {
      rmSync(shellPkgDir, { recursive: true, force: true })
      console.log('  [清理] 已删除 ' + shellPkgDir + '（壳包同版本重装保护）')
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
        rmSync(pkgDir, { recursive: true, force: true })
        console.log('  [清理] 已删除 ' + pkgDir + '（同版本 tarball 重装保护）')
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
      process.exit(1)
    }
    console.log(`  ✓ ${tarball}`)
  }

  console.log(
    `\n完成。验证: dsh plugin --profile ${flags.profile} ls  （或重启 dsh web 看插件生效）`,
  )
  console.log('卸载: dsh plugin --profile ' + flags.profile + ' remove <包名>（逐个）')
}
