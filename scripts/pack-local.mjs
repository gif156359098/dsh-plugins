#!/usr/bin/env node
// pack-local.mjs — 本地打包：把全部活跃插件打成 tarball，输出到
// <仓库根>/dist-tgz/（git-ignored），供「拷贝到另一台电脑 → install-local.mjs
// 安装」的开发期跨电脑同步（不涉及任何 npm registry / 线上发布）。
//
// 用法：
//   node scripts/pack-local.mjs [--dry-run] [pkg...]
//     pkg...      只打包指定的包目录（默认：全部声明 dsh.bundle 的插件）
//     --dry-run   只打印将要执行的命令，不执行
import { spawnSync } from 'node:child_process'
import { readFileSync, existsSync, openSync, closeSync, unlinkSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { discoverPackages, logRetiredSkip } from './lib/package-discovery.mjs'
import { pruneStaleTarballs, tarballName } from './lib/tarball-stage.mjs'

const USAGE = `用法:
  node scripts/pack-local.mjs [--dry-run] [pkg...]

  pkg...      只打包指定的包目录（默认：全部声明 dsh.bundle 的插件）
  --dry-run   只打印将要执行的命令，不执行

打包: node scripts/pack-local.mjs
安装: node scripts/install-local.mjs（另一台电脑）`

const args = process.argv.slice(2)
const flags = { dryRun: false }
const wanted = []
for (let i = 0; i < args.length; i++) {
  const arg = args[i]
  if (arg === '--dry-run') flags.dryRun = true
  else if (arg === '--help' || arg === '-h') {
    console.log(USAGE)
    process.exit(0)
  } else wanted.push(arg)
}

const onWin = process.platform === 'win32'

/**
 * 执行命令，stdout 捕获到临时文件（兼容受限环境：禁止子进程管道；也避免大输出缓冲）。
 * stderr 直接透传，让 prepare 构建日志可见。返回 {status, stdout}。
 */
function run(cmd, cmdArgs, opts = {}) {
  const { cwd, silent = false, dryRun = flags.dryRun } = opts
  if (dryRun) {
    if (!silent) console.log(`  ${cmd} ${cmdArgs.join(' ')}`)
    return { status: 0, stdout: '' }
  }
  const tmp = join(tmpdir(), `pack-local-${process.pid}-${Math.random().toString(36).slice(2)}.out`)
  const fd = openSync(tmp, 'w')
  let res
  try {
    res = spawnSync(cmd, cmdArgs, {
      cwd,
      stdio: ['ignore', fd, silent ? 'ignore' : 'inherit'],
      shell: onWin,
    })
  } finally {
    closeSync(fd)
  }
  if (res.error) throw res.error
  const stdout = existsSync(tmp) ? readFileSync(tmp, 'utf8').trim() : ''
  unlinkSync(tmp)
  return { status: res.status ?? 1, stdout }
}

// 定位仓库根，并确认在 dsh-plugins 仓库内
const rootProbe = run('git', ['rev-parse', '--show-toplevel'], { dryRun: false })
if (rootProbe.status !== 0 || !rootProbe.stdout) {
  console.error('pack-local: 必须在 dsh-plugins git 仓库内运行')
  process.exit(1)
}
const ROOT = rootProbe.stdout

// 发现插件包（公共逻辑）：packages/ 子目录中 package.json 声明了 dsh.bundle.patch 的目录。
// 退役包默认跳过（dsh.retired 标记）；显式指定包名时警告后仍打包（用户意图优先）。
// 注：归档到 packages-archived/ 的包不在扫描范围内，天然不参与打包。
const discovered = discoverPackages(ROOT)
const candidates = discovered.map((p) => p.name)
const retiredNames = new Set(discovered.filter((p) => p.retired).map((p) => p.name))
let packages
if (wanted.length > 0) {
  packages = wanted
  for (const name of wanted) {
    if (!candidates.includes(name)) {
      console.error(`pack-local: 未知包 "${name}"（当前发现: ${candidates.join(', ')}）`)
      process.exit(1)
    }
    if (retiredNames.has(name)) {
      console.warn(`pack-local: 警告：${name} 已退役，仍按显式指定打包`)
    }
  }
} else {
  packages = candidates.filter((name) => !retiredNames.has(name))
  for (const pkg of discovered) {
    if (pkg.retired) logRetiredSkip(pkg, 'pack-local: 跳过')
  }
}
if (packages.length === 0) {
  console.error('pack-local: 未发现任何可打包的包（全部已退役）')
  process.exit(1)
}

// tarball 统一放 <仓库根>/dist-tgz/（不入包目录，避免污染工作区；已在 .gitignore 中）
const stageDir = join(ROOT, 'dist-tgz')
if (!flags.dryRun) mkdirSync(stageDir, { recursive: true })

// 先清陈旧产物（改 scope / 升降版本后，旧 tarball 会与当前包并列留在 dist-tgz/）
const stale = pruneStaleTarballs(stageDir, discovered, flags.dryRun)
if (stale.length > 0) {
  console.log(
    (flags.dryRun ? 'pack-local: [dry-run] 将清理' : 'pack-local: 已清理') +
      ' ' +
      stale.length +
      ' 个陈旧 tarball（与当前包名/版本不符）：' +
      stale.join(', '),
  )
}

const packed = []
for (const pkg of packages) {
  const dir = join(ROOT, 'packages', pkg)
  const pkgJson = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  console.log(`\n== ${pkg} (${pkgJson.name}@${pkgJson.version}) ==`)

  // npm pack 会自动跑 prepare（node scripts/build.mjs）构建 lib/
  const pack = run(
    'npm',
    ['pack', '--json', '--no-audit', '--no-fund', `--pack-destination=${stageDir}`],
    { cwd: dir },
  )
  if (pack.status !== 0) {
    console.error(`pack-local: ${pkg} 打包失败（npm pack 退出码 ${pack.status}）`)
    process.exit(1)
  }
  let filename = null
  if (flags.dryRun) {
    // dry-run 不执行 pack，按 npm 命名约定合成（@scope/name -> scope-name-version.tgz）
    filename = tarballName(pkgJson.name, pkgJson.version)
  } else {
    // build.mjs 的 "built lib/index.js + lib/client.js" 会混入 stdout，从首个 '[' 处解析 JSON
    try {
      const list = JSON.parse(pack.stdout.slice(pack.stdout.indexOf('[')))
      filename = list?.[0]?.filename
    } catch {
      /* 非 JSON 时用正则取 filename 字段 */
    }
    if (!filename) filename = pack.stdout.match(/"filename":\s*"([^"]+\.tgz)"/)?.[1]
  }
  if (!filename) {
    console.error(`pack-local: ${pkg} 打包产物文件名无法解析`)
    process.exit(1)
  }
  const tarball = join(stageDir, filename)
  packed.push({ pkg, name: pkgJson.name, version: pkgJson.version, tarball })
  console.log(`  pack -> ${tarball}`)
}

// 汇总
console.log('\n完成，打包产物：')
for (const { name, version, tarball } of packed) {
  console.log(`  ${name}@${version} -> ${tarball}`)
}
console.log('\n拷贝 dist-tgz/ 到目标电脑后执行：pnpm install:local')
