#!/usr/bin/env node
// publish-local.mjs — 本地模拟 npm「打包 → 发布 → 下载 → 安装」全流程。
//
// 背景：插件尚未上 npm，但 `dsh plugin add` 本质是 pnpm 转发器（在 profile 目录跑
// pnpm add，装完 reconcile dsh.profile.bundles），所以只要让 pnpm 的下载来源指向
// 本地产物，就能用与 npm 完全相同的方式验证发布内容与安装行为。
//
//   - 默认（完整模拟，对应本地 registry）：build+pack → publish 到本地 registry
//     （verdaccio，http://localhost:4873）→ 把 <scope>:registry 写入 profile 的
//     .npmrc → 打印 dsh plugin add 命令。pnpm 随后真实走 HTTP 拉 metadata +
//     tarball、校验 integrity，与将来上 npm 的路径一致。
//   - --pack-only（轻量模拟）：只 build+pack 出 tarball，打印本地 tarball 安装命令，
//     不启动/不依赖 registry。
//
// 用法：
//   node scripts/publish-local.mjs [--dry-run] [--pack-only] [--registry <url>]
//                                  [--profile <name>] [--no-write-npmrc] [pkg...]
//     pkg...          只处理指定的包目录（默认：全部声明 dsh.bundle 的包）
//     --pack-only     只打包不发布（路线 A：本地 tarball 安装）
//     --registry url  本地 registry 地址（默认 http://localhost:4873）
//     --profile name  写入哪个 profile 的 .npmrc（默认 web）
//     --no-write-npmrc 不修改 profile .npmrc（发布后手动配 registry 时用）
//     --dry-run       只打印将要执行的命令，不执行
//
// 前置（完整模拟首次使用）：
//   npm install -g verdaccio     # 或 npx verdaccio
//   verdaccio                    # 保持运行，http://localhost:4873
//   npm adduser --registry http://localhost:4873   # 任意账号密码（默认配置允许建号）
//
// 安装（脚本跑完后，可反复执行）：
//   dsh plugin --profile web add @gif156359098/dsh-at-file
// 更新版本：bump version → 重跑本脚本 → dsh plugin --profile web add <pkg>@<version>
// 回退：删除 profile .npmrc 中 <scope>:registry 一行即可完全恢复走 npmjs。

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
} from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join } from 'node:path'

const USAGE = `用法:
  node scripts/publish-local.mjs [--dry-run] [--pack-only] [--registry <url>]
                                 [--profile <name>] [--no-write-npmrc] [pkg...]

  pkg...          只处理指定的包目录（默认：全部声明 dsh.bundle 的包）
  --pack-only     只打包不发布（路线 A：本地 tarball 安装）
  --registry url  本地 registry 地址（默认 http://localhost:4873）
  --profile name  写入哪个 profile 的 .npmrc（默认 web）
  --no-write-npmrc 不修改 profile .npmrc
  --no-shell      跳过 dsh-desktop-shell 平台包打包
  --dry-run       只打印将要执行的命令，不执行

完整模拟: node scripts/publish-local.mjs
轻量打包: node scripts/publish-local.mjs --pack-only`

const args = process.argv.slice(2)
const flags = {
  dryRun: false,
  packOnly: false,
  registry: 'http://localhost:4873',
  profile: 'web',
  writeNpmrc: true,
  shell: true,
}
const wanted = []
for (let i = 0; i < args.length; i++) {
  const arg = args[i]
  if (arg === '--dry-run') flags.dryRun = true
  else if (arg === '--pack-only') flags.packOnly = true
  else if (arg === '--registry') flags.registry = args[++i]
  else if (arg === '--profile') flags.profile = args[++i]
  else if (arg === '--no-write-npmrc') flags.writeNpmrc = false
  else if (arg === '--no-shell') flags.shell = false
  else if (arg === '--help' || arg === '-h') {
    console.log(USAGE)
    process.exit(0)
  } else wanted.push(arg)
}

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
  const tmp = join(
    tmpdir(),
    `publish-local-${process.pid}-${Math.random().toString(36).slice(2)}.out`,
  )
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

// Windows 上 npm/pnpm 是 .cmd shim，spawnSync 直接拉起会 ENOENT/EINVAL；
// 与 dsh 自身的 pnpm 转发器一致，用 shell（cmd.exe /c）执行。
const onWin = process.platform === 'win32'

// 定位仓库根，并确认在 dsh-plugins 仓库内
const rootProbe = run('git', ['rev-parse', '--show-toplevel'], { dryRun: false })
if (rootProbe.status !== 0 || !rootProbe.stdout) {
  console.error('publish-local: 必须在 dsh-plugins git 仓库内运行')
  process.exit(1)
}
const ROOT = rootProbe.stdout

// 发现包：packages/ 子目录中 package.json 声明了 dsh.bundle.patch 的目录
const packagesRoot = join(ROOT, 'packages')
const candidates = readdirSync(packagesRoot, { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .filter((name) => {
    const p = join(packagesRoot, name, 'package.json')
    try {
      return JSON.parse(readFileSync(p, 'utf8')).dsh?.bundle?.patch !== undefined
    } catch {
      return false
    }
  })
  .sort()
const packages = wanted.length > 0 ? wanted : candidates
for (const name of wanted) {
  if (!candidates.includes(name)) {
    console.error(`publish-local: 未知包 "${name}"（当前发现: ${candidates.join(', ')}）`)
    process.exit(1)
  }
}
if (packages.length === 0) {
  console.error('publish-local: 未发现任何声明 dsh.bundle 的包')
  process.exit(1)
}

// tarball 统一放 <仓库根>/dist-tgz/（不入包目录，避免污染工作区；已在 .gitignore 中）
const stageDir = join(ROOT, 'dist-tgz')
if (!flags.dryRun) mkdirSync(stageDir, { recursive: true })

const scopes = new Set()
const packed = []
for (const pkg of packages) {
  const dir = join(packagesRoot, pkg)
  const pkgJson = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  const scope = pkgJson.name.startsWith('@') ? pkgJson.name.split('/')[0] : null
  if (scope) scopes.add(scope)
  console.log(`\n== ${pkg} (${pkgJson.name}@${pkgJson.version}) ==`)

  // 1) 打包：npm pack 会先跑 prepare（node scripts/build.mjs）自动构建 lib/
  const pack = run(
    'npm',
    ['pack', '--json', '--no-audit', '--no-fund', `--pack-destination=${stageDir}`],
    { cwd: dir },
  )
  if (pack.status !== 0) {
    console.error(`publish-local: ${pkg} 打包失败（npm pack 退出码 ${pack.status}）`)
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
    console.error(`publish-local: ${pkg} 打包产物文件名无法解析`)
    process.exit(1)
  }
  const tarball = join(stageDir, filename)
  packed.push({ pkg, name: pkgJson.name, version: pkgJson.version, tarball })
  console.log(`  pack -> ${tarball}`)

  // 2) 发布到本地 registry（--pack-only 时跳过）
  if (!flags.packOnly) {
    const ping = run('npm', ['ping', '--registry', flags.registry], { silent: true })
    if (ping.status !== 0) {
      console.error(`publish-local: 本地 registry ${flags.registry} 不可达（npm ping 失败）`)
      console.error(
        `  请先启动: verdaccio   （首次: npm install -g verdaccio && npm adduser --registry ${flags.registry}）`,
      )
      process.exit(1)
    }
    const pub = run('pnpm', ['publish', '--registry', flags.registry], { cwd: dir })
    if (pub.status !== 0) {
      console.error(`publish-local: ${pkg} 发布失败（pnpm publish 退出码 ${pub.status}）`)
      console.error(
        `  常见原因：未 adduser（npm adduser --registry ${flags.registry}）、版本已存在（bump 后重发）`,
      )
      process.exit(1)
    }
    console.log(`  publish -> ${flags.registry}`)

    // 3) 下载侧验证：从 registry 读取元数据，确认包与 dist-tag 可解析（dry-run 无真实输出，跳过）
    if (flags.dryRun) continue
    const view = run(
      'npm',
      ['view', pkgJson.name, 'dist-tags', '--registry', flags.registry, '--json'],
      { silent: true },
    )
    if (view.status !== 0 || !view.stdout.trim()) {
      console.error(`publish-local: ${pkg} 发布后无法从 registry 解析（npm view 失败）`)
      process.exit(1)
    }
    let tags = view.stdout
    try {
      tags = JSON.stringify(JSON.parse(view.stdout))
    } catch {
      /* 保持原文 */
    }
    console.log(`  verify dist-tags: ${tags}`)
  }
}

// 2.5) dsh-desktop-shell 平台包：dsh-desktop 的 optionalDependencies（npm 上架形态，
// 版本号 spec）。本地安装时 install-local.mjs 会写 profile overrides 重定向到这里的
// tarball，安装命令与 npm 完全一致（单条 dsh plugin add dsh-desktop）。
const shellPacked = []
if (flags.shell) {
  const shellRoot = join(ROOT, 'packages', 'dsh-desktop-shell')
  const distRoot = join(shellRoot, 'dist')
  const desktopJson = join(ROOT, 'packages', 'dsh-desktop', 'package.json')
  const desktopDeps = existsSync(desktopJson)
    ? (JSON.parse(readFileSync(desktopJson, 'utf8')).optionalDependencies ?? {})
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
  // 已构建平台 = dist/<platform>/bin 存在（build:win 等只产出 bin/，npm 平台包目录
  // pkg/ 需经 scripts/publish.mjs 生成——只按 pkg/ 发现会让壳被静默跳过）
  let platforms = []
  try {
    platforms = readdirSync(distRoot).filter((d) => existsSync(join(distRoot, d, 'bin')))
  } catch {
    /* 壳未构建 */
  }
  if (platforms.length > 0) console.log('\n== dsh-desktop-shell 平台包 ==')
  for (const platform of platforms.sort()) {
    const pkgDir = join(distRoot, platform, 'pkg')
    const guessedName = '@gif156359098/dsh-desktop-shell-' + platform
    const version = resolveVersion(guessedName)
    if (!version) {
      console.error(
        'publish-local: 无法确定壳平台包 ' +
          guessedName +
          ' 的版本（dsh-desktop 未声明且壳仓库无 version）',
      )
      process.exit(1)
    }
    // 每次重新生成 pkg/（幂等，覆盖旧产物）：publish.mjs 需显式版本参数，生成的
    // package.json 版本与 dsh-desktop 声明对齐、bin/ 与 dist/<platform>/bin 一致
    const gen = run('node', ['scripts/publish.mjs', platform, version], { cwd: shellRoot })
    if (gen.status !== 0) {
      console.error('publish-local: 生成壳平台包失败（' + guessedName + '）')
      process.exit(1)
    }
    const shellJson = existsSync(join(pkgDir, 'package.json'))
      ? JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'))
      : { name: guessedName, version }
    const spec = desktopDeps[shellJson.name]
    if (spec === undefined) {
      // name 不在 dsh-desktop optionalDependencies 中（典型：scope 前缀不一致），
      // 若不拦下，pnpm 侧 optionalDependencies 找不到对应包、本地 overrides 也失效
      console.warn(
        'publish-local: 名字不匹配！dsh-desktop 未声明依赖 ' +
          shellJson.name +
          '（已声明: ' +
          Object.keys(desktopDeps).join(', ') +
          '）——' +
          '请检查壳平台包 name 的 scope 前缀是否与 dsh-desktop 一致（应统一为 @gif156359098/）',
      )
    } else if (spec.replace(/^[~^]/, '') !== shellJson.version) {
      console.warn(
        'publish-local: 版本不一致！dsh-desktop 声明 ' +
          shellJson.name +
          '@' +
          spec +
          '，' +
          '壳实际 ' +
          shellJson.version +
          '——安装端可能拿到不匹配的壳（发布前请对齐）',
      )
    }
    const pack = run(
      'npm',
      ['pack', '--json', '--no-audit', '--no-fund', '--pack-destination=' + stageDir],
      { cwd: pkgDir },
    )
    if (pack.status !== 0) {
      console.error('publish-local: ' + shellJson.name + ' 打包失败')
      process.exit(1)
    }
    let filename = null
    if (flags.dryRun) {
      filename =
        shellJson.name.replace(/^@/, '').replace('/', '-') + '-' + shellJson.version + '.tgz'
    } else {
      try {
        filename = JSON.parse(pack.stdout.slice(pack.stdout.indexOf('[')))?.[0]?.filename
      } catch {
        /* 见下 */
      }
      if (!filename) filename = pack.stdout.match(/"filename":\s*"([^"]+\.tgz)"/)?.[1]
    }
    if (!filename) {
      console.error('publish-local: ' + shellJson.name + ' 打包产物文件名无法解析')
      process.exit(1)
    }
    const tarball = join(stageDir, filename)
    shellPacked.push({ name: shellJson.name, version: shellJson.version, tarball })
    console.log('  pack -> ' + tarball)
  }
  if (platforms.length === 0) {
    console.warn(
      'publish-local: 未发现已构建的 dsh-desktop-shell 平台包（dist/<platform>/bin）——' +
        '若需本地安装 dsh-desktop，请先构建壳（pnpm run build:win 等），否则壳会缺失',
    )
  }
}

// 3) 把 <scope>:registry 写入 profile .npmrc（幂等；只增改这一行，不动其他行）
const profileDir = join(homedir(), '.dsh', 'profiles', flags.profile)
const npmrcPath = join(profileDir, '.npmrc')
if (!flags.packOnly && flags.writeNpmrc && scopes.size > 0) {
  if (!flags.dryRun && !existsSync(profileDir)) {
    console.error(`publish-local: profile 目录不存在: ${profileDir}`)
    process.exit(1)
  }
  const existing = flags.dryRun
    ? []
    : existsSync(npmrcPath)
      ? readFileSync(npmrcPath, 'utf8').split(/\r?\n/)
      : []
  const lines = [...existing]
  for (const scope of [...scopes].sort()) {
    const line = `${scope}:registry=${flags.registry}`
    const idx = lines.findIndex((l) => l.startsWith(`${scope}:registry=`))
    if (idx === -1) {
      lines.push(line)
      console.log(`  .npmrc 添加: ${line}`)
    } else if (lines[idx] !== line) {
      console.log(`  .npmrc 更新: ${lines[idx]} -> ${line}`)
      lines[idx] = line
    } else {
      console.log(`  .npmrc 已就绪: ${line}`)
    }
  }
  if (!flags.dryRun) {
    const trimmed = lines.filter((l, i) => !(l === '' && i === lines.length - 1))
    writeFileSync(npmrcPath, trimmed.join('\n') + '\n')
  }
  console.log(`  -> ${npmrcPath}`)
} else if (flags.packOnly) {
  console.log('\n(--pack-only) 未发布、未改 .npmrc；用本地 tarball 安装：')
} else if (!flags.writeNpmrc) {
  console.log('\n(--no-write-npmrc) 未改 .npmrc；请自行在 profile .npmrc 配置 registry：')
  for (const scope of scopes) console.log(`  ${scope}:registry=${flags.registry}`)
}

// 4) 汇总安装命令
console.log('\n完成，安装：')
if (shellPacked.length > 0) {
  console.log('  壳平台包（经 profile overrides 随 dsh-desktop 自动安装，无需单独 add）:')
  for (const { name, tarball } of shellPacked) console.log('    ' + name + ' -> ' + tarball)
}
for (const { name, version, tarball } of packed) {
  if (flags.packOnly) {
    console.log(`  dsh plugin --profile ${flags.profile} add "${tarball}"`)
  } else {
    console.log(`  dsh plugin --profile ${flags.profile} add ${name}`)
    console.log(`  固定版本: dsh plugin --profile ${flags.profile} add ${name}@${version}`)
  }
}
if (!flags.packOnly) {
  console.log('\n更新流程: 改版本号 → 重跑本脚本 → 重新 add（remove 后 add 最稳）')
  console.log('回退: 删除 profile .npmrc 中 <scope>:registry 一行即恢复走 npmjs')
}
