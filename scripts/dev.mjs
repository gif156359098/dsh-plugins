#!/usr/bin/env node
/**
 * 开发期热同步 watcher（pnpm dev）
 *
 * 目标：把"改代码 → 打包 tarball → pnpm install → 刷新/重启"这条慢链路，换成
 *       "改代码 → 秒级增量重建 → 直接同步进 desktop profile 已装插件目录"。
 *
 * 为什么是"拷贝同步"而不是"目录链接安装"：
 *   实测 install_bundle(本地目录) 对"有依赖的构建插件"会踩 DSH 加载器的依赖解析
 *   缺陷（ENOENT .../profiles/<p>/node_modules/node_modules），application=failed；
 *   而无依赖插件链接正常。因此保留现有 tarball 拷贝安装的目录结构，改用本脚本把
 *   构建产物同步进去，最稳。
 *
 * 为什么 reload 要单独一步：
 *   实测①文件变化 HMR 不会自动重组 host；②touch/改写 profile package.json 也不触发
 *   重组；③只有 set_plugin(entryId, enabled:true) 会在进程内重组并加载新代码（免重启）。
 *   set_plugin 是宿主能力（agent 工具），普通脚本调不到，所以脚本只负责"重建 + 同步"，
 *   host 半由「插件页把该插件关→开」或让 agent 执行 set_plugin 完成；client 半刷新页面即可。
 *
 * 用法：
 *   pnpm dev                 # 监听所有含 dsh.bundle 的包，同步到 desktop profile
 *   pnpm dev --profile web   # 指定 profile
 *   pnpm dev --once          # 只做一次全量 build+sync 后退出（不常驻）
 *
 * 同步范围：lib/ + locale/*.json + icon.svg + docs/（docs 供插件详情页 meta.detail 的图片）
 * 结构变更（改 package.json 依赖 / exports / dsh 字段）仍需
 *   pnpm pack:local && pnpm install:local:desktop
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PACKAGES_DIR = path.join(ROOT, 'packages')

function parseArgs(argv) {
  const out = { profile: process.env.DSH_PROFILE || 'desktop', once: false, filter: '' }
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    if (a === '--profile') out.profile = argv[++i]
    else if (a.startsWith('--profile=')) out.profile = a.slice('--profile='.length)
    else if (a === '--once') out.once = true
    else if (a === '--filter') out.filter = argv[++i]
    else if (a.startsWith('--filter=')) out.filter = a.slice('--filter='.length)
  }
  return out
}
const ARGS = parseArgs(process.argv.slice(2))

function resolveDshHome() {
  const raw = typeof process.env.DSH_HOME === 'string' ? process.env.DSH_HOME : ''
  const value = raw.trim() === '' ? path.join(os.homedir(), '.dsh') : raw
  const expanded = value.startsWith('~')
    ? path.join(os.homedir(), value.replace(/^~[/\\]?/, ''))
    : value
  return path.resolve(expanded)
}
const DSH_HOME = resolveDshHome()
const PROFILE_NM = path.join(DSH_HOME, 'profiles', ARGS.profile, 'node_modules')

/** 读取 packages/* 下所有带 dsh.bundle 的组合包（跳过纯库 / 归档）。 */
function loadPackages() {
  const list = []
  for (const entry of fs.readdirSync(PACKAGES_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const dir = path.join(PACKAGES_DIR, entry.name)
    const pkgFile = path.join(dir, 'package.json')
    if (!fs.existsSync(pkgFile)) continue
    let pkg
    try {
      pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'))
    } catch {
      continue
    }
    if (!pkg.dsh || !pkg.dsh.bundle) continue // 纯库（如 dsh-search-lib）无 dsh.bundle
    if (pkg.dsh.retired) continue
    if (!pkg.name) continue
    list.push({ name: pkg.name, dir })
  }
  return list
}

function targetDirFor(pkgName) {
  return path.join(PROFILE_NM, ...pkgName.split('/'))
}

/** 把构建产物同步进 profile 已装目录（先删再拷，绕开 pnpm 硬链接共享 inode）。 */
function syncPackage(pkg) {
  const target = targetDirFor(pkg.name)
  if (!fs.existsSync(target)) {
    console.log(
      `  ! ${pkg.name} 未安装在 ${ARGS.profile} profile，跳过同步。首次请先跑 pnpm install:local:${ARGS.profile}`,
    )
    return false
  }
  const srcLib = path.join(pkg.dir, 'lib')
  const tgtLib = path.join(target, 'lib')
  if (!fs.existsSync(srcLib)) {
    console.log(`  ! ${pkg.name} 没有 lib/（先构建？），跳过同步`)
    return false
  }
  fs.rmSync(tgtLib, { recursive: true, force: true })
  fs.cpSync(srcLib, tgtLib, { recursive: true })
  for (const extra of ['locale', 'docs', 'icon.svg']) {
    const src = path.join(pkg.dir, extra)
    if (!fs.existsSync(src)) continue
    const dst = path.join(target, extra)
    fs.rmSync(dst, { recursive: true, force: true })
    fs.cpSync(src, dst, { recursive: true })
  }
  return true
}

function runBuild(pkg) {
  const t0 = Date.now()
  const res = spawnSync(process.execPath, [path.join(pkg.dir, 'scripts', 'build.mjs')], {
    cwd: pkg.dir,
    stdio: 'inherit',
  })
  if (res.error) {
    console.error(`  x ${pkg.name} 构建抛错：${res.error.message}`)
    return false
  }
  if (res.status !== 0) {
    console.error(`  x ${pkg.name} 构建失败（exit ${res.status}）`)
    return false
  }
  const ok = syncPackage(pkg)
  const ms = Date.now() - t0
  if (ok) {
    console.log(`
[ok] ${pkg.name} 重建+同步完成（${ms}ms）`)
    console.log(`     host 半生效：插件页把该插件「关→开」，或对 agent 说「重载 ${pkg.name}」`)
    console.log(`     client 半生效：浏览器自动热更；若未变，刷新页面即可\n`)
  }
  return ok
}

let packages = loadPackages()
if (ARGS.filter) packages = packages.filter((p) => p.name.includes(ARGS.filter))
if (packages.length === 0) {
  console.error('没有找到任何带 dsh.bundle 的包，退出。')
  process.exit(1)
}

console.log('DSH 插件开发 watcher')
console.log(`  profile : ${ARGS.profile}`)
console.log(`  目标目录: ${PROFILE_NM}`)
console.log('  监听包：')
for (const p of packages) {
  const installed = fs.existsSync(targetDirFor(p.name)) ? '已安装' : '未安装(需先 install)'
  console.log(`    - ${p.name}  [${installed}]`)
}

if (ARGS.once) {
  let okAll = true
  for (const p of packages) {
    console.log(`\n=== build+sync ${p.name} ===`)
    if (!runBuild(p)) okAll = false
  }
  process.exit(okAll ? 0 : 1)
}

// 只监听源码 / 本地化 / 图标，避免监听到 build 写出的 lib/ 造成自触发死循环。
const timers = new Map()
function schedule(pkg, reason) {
  const prev = timers.get(pkg.name)
  if (prev) clearTimeout(prev)
  timers.set(
    pkg.name,
    setTimeout(() => {
      timers.delete(pkg.name)
      console.log(`\n[change] ${pkg.name} (${reason})`)
      runBuild(pkg)
    }, 250),
  )
}

let watching = 0
for (const pkg of packages) {
  const watchPaths = [path.join(pkg.dir, 'src')]
  const localeDir = path.join(pkg.dir, 'locale')
  if (fs.existsSync(localeDir)) watchPaths.push(localeDir)
  const iconFile = path.join(pkg.dir, 'icon.svg')
  if (fs.existsSync(iconFile)) watchPaths.push(iconFile)
  const docsDir = path.join(pkg.dir, 'docs')
  if (fs.existsSync(docsDir)) watchPaths.push(docsDir)
  for (const wp of watchPaths) {
    try {
      fs.watch(wp, { recursive: true }, (_evt, filename) => {
        const rel = filename ? String(filename) : ''
        const reason = wp.endsWith('src') ? rel || 'src' : path.basename(wp)
        schedule(pkg, reason)
      })
      watching += 1
    } catch (err) {
      console.warn(`  ! 无法监听 ${wp}: ${err.message}`)
    }
  }
}

console.log(`\n监听中（${watching} 个路径）… 改动源码会自动重建并同步；Ctrl+C 退出。`)
console.log('提示：host 半改动需「插件页关→开」或让 agent 重载；client 半刷新页面。\n')

process.on('SIGINT', () => {
  console.log('\n退出 watcher。')
  process.exit(0)
})
