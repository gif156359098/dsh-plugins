#!/usr/bin/env node
// pack-local.mjs — 本地打包：把全部插件（+ dsh-desktop-shell 平台包）打成 tarball，
// 输出到 <仓库根>/dist-tgz/（git-ignored），供「拷贝到另一台电脑 → install-local.mjs
// 安装」的开发期跨电脑同步（不涉及任何 npm registry / 线上发布）。
//
// 用法：
//   node scripts/pack-local.mjs [--dry-run] [--no-shell] [pkg...]
//     pkg...      只打包指定的包目录（默认：全部声明 dsh.bundle 的插件）
//     --no-shell  跳过 dsh-desktop-shell 平台包打包
//     --dry-run   只打印将要执行的命令，不执行
//
// 壳平台包：检测 packages/dsh-desktop-shell/dist/<platform>/bin 的构建产物，
// 每次重新生成 dist/<platform>/pkg（package.json + 复制 bin/，幂等覆盖旧产物）
// 再打包——版本号取 dsh-desktop optionalDependencies 的 spec（去 ^/~），回退壳
// 仓库 version；名字/版本不一致时警告（安装端 overrides 会失效）。
import { spawnSync } from 'node:child_process'
import {
  readdirSync,
  readFileSync,
  existsSync,
  openSync,
  closeSync,
  unlinkSync,
  writeFileSync,
  mkdirSync,
  cpSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { discoverPackages, logRetiredSkip } from './lib/package-discovery.mjs'

const USAGE = `用法:
  node scripts/pack-local.mjs [--dry-run] [--no-shell] [pkg...]

  pkg...      只打包指定的包目录（默认：全部声明 dsh.bundle 的插件）
  --no-shell  跳过 dsh-desktop-shell 平台包打包
  --dry-run   只打印将要执行的命令，不执行

打包: node scripts/pack-local.mjs
安装: node scripts/install-local.mjs（另一台电脑）`

const args = process.argv.slice(2)
const flags = { dryRun: false, shell: true }
const wanted = []
for (let i = 0; i < args.length; i++) {
  const arg = args[i]
  if (arg === '--dry-run') flags.dryRun = true
  else if (arg === '--no-shell') flags.shell = false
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
    filename = `${pkgJson.name.replace(/^@/, '').replace('/', '-')}-${pkgJson.version}.tgz`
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

// ---- dsh-desktop-shell 平台包：dsh-desktop 的 optionalDependencies（版本号 spec）。
// 安装端 install-local.mjs 写 profile overrides 重定向到这里的 tarball，本地与 npm
// 同为单条 dsh plugin add dsh-desktop，壳自动随依赖解析装入。----
const shellPacked = []
if (flags.shell) {
  const shellRoot = join(ROOT, 'packages', 'dsh-desktop-shell')
  const distRoot = join(shellRoot, 'dist')
  const desktopDeps = existsSync(join(ROOT, 'packages', 'dsh-desktop', 'package.json'))
    ? (JSON.parse(readFileSync(join(ROOT, 'packages', 'dsh-desktop', 'package.json'), 'utf8'))
        .optionalDependencies ?? {})
    : {}
  let shellVersion = null
  try {
    shellVersion = JSON.parse(readFileSync(join(shellRoot, 'package.json'), 'utf8')).version
  } catch {
    /* 壳未初始化 */
  }
  // 平台包版本：优先取 dsh-desktop optionalDependencies 的 spec（去 ^/~ 前缀），回退壳仓库 version
  const resolveVersion = (name) => {
    const spec = desktopDeps[name]
    if (typeof spec === 'string') {
      const stripped = spec.replace(/^[~^]/, '')
      if (/^\d/.test(stripped)) return stripped
    }
    return shellVersion
  }
  // 已构建平台 = dist/<platform>/bin 存在（build:win 等只产出 bin/；pkg/ 由本脚本生成）
  let platforms = []
  try {
    platforms = readdirSync(distRoot).filter((d) => existsSync(join(distRoot, d, 'bin')))
  } catch {
    /* 壳未构建 */
  }
  // platform -> os/cpu 约束（npm 平台包字段，pnpm 按 os/cpu 过滤可选依赖）
  const PLATFORM_META = {
    'win32-x64': { os: ['win32'], cpu: ['x64'] },
    'darwin-universal': { os: ['darwin'], cpu: ['any'] },
    'linux-x64': { os: ['linux'], cpu: ['x64'] },
  }
  if (platforms.length > 0) console.log('\n== dsh-desktop-shell 平台包 ==')
  for (const platform of platforms.sort()) {
    const pkgDir = join(distRoot, platform, 'pkg')
    const guessedName = '@gif156359098/dsh-desktop-shell-' + platform
    const version = resolveVersion(guessedName)
    if (!version) {
      console.error(
        `pack-local: 无法确定壳平台包 ${guessedName} 的版本（dsh-desktop 未声明且壳仓库无 version）`,
      )
      process.exit(1)
    }
    // 幂等重新生成 pkg/（package.json + 复制 bin/，与 dist/<platform>/bin 一致）
    if (!flags.dryRun) {
      rmSync(pkgDir, { recursive: true, force: true })
      mkdirSync(pkgDir, { recursive: true })
      const meta = PLATFORM_META[platform] ?? { os: [], cpu: [] }
      writeFileSync(
        join(pkgDir, 'package.json'),
        JSON.stringify(
          {
            name: guessedName,
            version,
            description: `dsh-desktop shell binary for ${platform}`,
            os: meta.os,
            cpu: meta.cpu,
            files: ['bin'],
          },
          null,
          2,
        ) + '\n',
      )
      cpSync(join(distRoot, platform, 'bin'), join(pkgDir, 'bin'), { recursive: true })
    }
    const spec = desktopDeps[guessedName]
    if (spec === undefined) {
      console.warn(
        `pack-local: 名字不匹配！dsh-desktop 未声明依赖 ${guessedName}（已声明: ${Object.keys(desktopDeps).join(', ')}）——` +
          '请检查壳平台包 name 的 scope 前缀是否与 dsh-desktop 一致（应统一为 @gif156359098/）',
      )
    } else if (spec.replace(/^[~^]/, '') !== version) {
      console.warn(
        `pack-local: 版本不一致！dsh-desktop 声明 ${guessedName}@${spec}，壳实际 ${version}——` +
          '安装端可能拿到不匹配的壳（发布前请对齐）',
      )
    }
    const pack = run(
      'npm',
      ['pack', '--json', '--no-audit', '--no-fund', `--pack-destination=${stageDir}`],
      { cwd: pkgDir },
    )
    if (pack.status !== 0) {
      console.error(`pack-local: ${guessedName} 打包失败`)
      process.exit(1)
    }
    let filename = null
    if (flags.dryRun) {
      filename = guessedName.replace(/^@/, '').replace('/', '-') + '-' + version + '.tgz'
    } else {
      try {
        filename = JSON.parse(pack.stdout.slice(pack.stdout.indexOf('[')))?.[0]?.filename
      } catch {
        /* 见下 */
      }
      if (!filename) filename = pack.stdout.match(/"filename":\s*"([^"]+\.tgz)"/)?.[1]
    }
    if (!filename) {
      console.error(`pack-local: ${guessedName} 打包产物文件名无法解析`)
      process.exit(1)
    }
    const tarball = join(stageDir, filename)
    shellPacked.push({ name: guessedName, version, tarball })
    console.log(`  pack -> ${tarball}`)
  }
  if (platforms.length === 0) {
    console.warn(
      'pack-local: 未发现已构建的 dsh-desktop-shell 平台包（dist/<platform>/bin）——' +
        '若需本地安装 dsh-desktop，请先构建壳（pnpm run build:shell:win 等），否则壳会缺失',
    )
  }
}

// 汇总
console.log('\n完成，打包产物：')
for (const { name, version, tarball } of packed) {
  console.log(`  ${name}@${version} -> ${tarball}`)
}
if (shellPacked.length > 0) {
  console.log('壳平台包（经 profile overrides 随 dsh-desktop 自动安装，无需单独 add）：')
  for (const { name, version, tarball } of shellPacked) {
    console.log(`  ${name}@${version} -> ${tarball}`)
  }
}
console.log('\n拷贝 dist-tgz/ 到目标电脑后执行：pnpm install:local')
