#!/usr/bin/env node
// publish-git.mjs — 把 monorepo 内声明 `dsh.bundle` 的插件包以 git 分支形式发布到 origin，
// 供 `dsh plugin add github:<user>/dsh-plugins#release/<pkg>` 私有直装。
//
// 背景：pnpm 的 git 依赖不支持 monorepo 子目录（pnpm/pnpm#7483），所以每个包需要一条
// 「包内容位于分支根」的发布分支。发布分支由 `git subtree split` 生成（保留包历史）；
// 若该命令不可用（如 sh.exe 环境受限），自动回退到纯 git 管道（commit-tree）的
// 单提交快照分支——两种产物对安装端完全等价。
//
// 用法：
//   node scripts/publish-git.mjs [--dry-run] [--no-push] [--tag] [pkg...]
//     pkg...   只发布指定的包目录（默认：全部声明 dsh.bundle 的包）
//     --tag    同时为每个发布分支打 <pkg>@<version> 标签（version 取自 package.json）并推送
//     --no-push 只生成本地发布分支，不推送到 origin（检查产物用）
//     --dry-run 只打印将要执行的命令，不实际执行
//
// 安装（目标机器）：
//   dsh plugin --profile web add 'github:<user>/dsh-plugins#release/<pkg>'
// 首次安装 pnpm 会拦截 git 依赖的 prepare 构建脚本，把报错打印的 key 加入
// <profile>/pnpm-workspace.yaml 的 allowBuilds 后重跑即可（dsh 会自动提示写法）。

import { spawnSync } from 'node:child_process'
import { readFileSync, existsSync, openSync, closeSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { discoverPackages, logRetiredSkip } from './lib/package-discovery.mjs'

const USAGE = `用法:
  node scripts/publish-git.mjs [--dry-run] [--no-push] [--tag] [pkg...]

  pkg...      只发布指定的包目录（默认：全部声明 dsh.bundle 的包）
  --tag       同时打 <pkg>@<version> 标签（version 取自 package.json）并推送
  --no-push   只生成本地发布分支，不推送 origin
  --dry-run   只打印命令，不执行

发布分支: release/<pkg>
安装: dsh plugin --profile web add 'github:<user>/dsh-plugins#release/<pkg>'`

const args = process.argv.slice(2)
const flags = { dryRun: false, noPush: false, tag: false }
const wanted = []
for (const arg of args) {
  if (arg === '--dry-run') flags.dryRun = true
  else if (arg === '--no-push') flags.noPush = true
  else if (arg === '--tag') flags.tag = true
  else if (arg === '--help' || arg === '-h') {
    console.log(USAGE)
    process.exit(0)
  } else wanted.push(arg)
}

/** git 封装：stdio inherit 展示输出；dry-run 时只打印。返回 {status, stdout}。 */
function git(gitArgs, opts = {}) {
  const { silent = false, dryRun = flags.dryRun } = opts
  if (dryRun) {
    if (!silent) console.log(`  git ${gitArgs.join(' ')}`)
    return { status: 0, stdout: '' }
  }
  // stdout 经临时文件 fd 捕获而非管道：既兼容受限环境（禁止子进程管道），也避免大输出缓冲问题
  const tmp = join(
    tmpdir(),
    `publish-git-${process.pid}-${Math.random().toString(36).slice(2)}.out`,
  )
  const fd = openSync(tmp, 'w')
  let res
  try {
    res = spawnSync('git', gitArgs, { stdio: ['ignore', fd, silent ? 'ignore' : 'inherit'] })
  } finally {
    closeSync(fd)
  }
  if (res.error) throw res.error
  const stdout = existsSync(tmp) ? readFileSync(tmp, 'utf8').trim() : ''
  unlinkSync(tmp)
  return { status: res.status ?? 1, stdout }
}

// 定位仓库根，并确认在 dsh-plugins 仓库内
const rootProbe = git(['rev-parse', '--show-toplevel'], { dryRun: false })
if (rootProbe.status !== 0 || !rootProbe.stdout) {
  console.error('publish-git: 必须在 dsh-plugins git 仓库内运行')
  process.exit(1)
}
const ROOT = rootProbe.stdout
const headSha = git(['rev-parse', 'HEAD'], { dryRun: false }).stdout

// 发现包（公共逻辑）：packages/ 子目录中 package.json 声明了 dsh.bundle.patch 的目录。
// 退役包默认跳过（dsh.retired 标记）；显式指定包名时警告后仍发布（用户意图优先）。
const discovered = discoverPackages(ROOT)
const candidates = discovered.map((p) => p.name)
const retiredNames = new Set(discovered.filter((p) => p.retired).map((p) => p.name))
let packages
if (wanted.length > 0) {
  packages = wanted
  for (const name of wanted) {
    if (!candidates.includes(name)) {
      console.error(`publish-git: 未知包 "${name}"（当前发现: ${candidates.join(', ')}）`)
      process.exit(1)
    }
    if (retiredNames.has(name)) {
      console.warn(`publish-git: 警告：${name} 已退役，仍按显式指定发布`)
    }
  }
} else {
  packages = candidates.filter((name) => !retiredNames.has(name))
  for (const pkg of discovered) {
    if (pkg.retired) logRetiredSkip(pkg, 'publish-git: 跳过')
  }
}
if (packages.length === 0) {
  console.error('publish-git: 未发现任何可发布的包（全部已退役）')
  process.exit(1)
}

// 远程 shorthand（用于打印安装命令）
let installSpec = null
{
  const url = git(['remote', 'get-url', 'origin'], { dryRun: false, silent: true }).stdout
  const m = url && url.match(/^https:\/\/github\.com\/([^/]+)\/([^/]+?)(?:\.git)?$/)
  if (m) installSpec = `github:${m[1]}/${m[2]}`
  else if (url) installSpec = `git+${url}`
}

const dirty = git(['status', '--porcelain'], { dryRun: false, silent: true }).stdout
if (dirty) {
  console.warn('publish-git: 工作区有未提交改动 —— 发布的是 HEAD 提交的内容，未提交改动不会被发布')
}

for (const pkg of packages) {
  const branch = `release/${pkg}`
  const prefixCheck = git(['rev-parse', '-q', '--verify', `HEAD:packages/${pkg}`], {
    dryRun: false,
    silent: true,
  })
  if (prefixCheck.status !== 0) {
    console.error(`publish-git: 仓库根没有目录 "${pkg}"，跳过`)
    continue
  }
  const pkgJson = JSON.parse(readFileSync(join(ROOT, 'packages', pkg, 'package.json'), 'utf8'))
  console.log(`\n== ${pkg} (${pkgJson.version}) -> ${branch} ==`)

  // 1) 优先 git subtree split（保留包历史）；失败回退纯 git 管道快照分支
  git(['branch', '-D', branch], { silent: true }) // 已存在则删除，保证每次重新生成
  const split = git(['subtree', 'split', `--prefix=packages/${pkg}`, '-b', branch])
  if (split.status !== 0) {
    console.warn(
      `  subtree split 不可用（${split.status === 127 ? 'git subtree 未安装' : '执行失败'}），回退 commit-tree 快照分支`,
    )
    const tree = git(['rev-parse', `HEAD:packages/${pkg}`], { dryRun: false }).stdout
    const parent =
      git(['rev-parse', '-q', '--verify', `refs/heads/${branch}`], { dryRun: false, silent: true })
        .stdout || null
    const commitArgs = ['commit-tree', tree, '-m', `publish ${pkg} @ ${headSha.slice(0, 12)}`]
    if (parent) commitArgs.push('-p', parent)
    const commit = git(commitArgs).stdout
    if (!commit) {
      console.error(`publish-git: 生成 ${branch} 失败`)
      process.exit(1)
    }
    git(['branch', '-f', branch, commit])
  }

  // 2) 推送
  if (!flags.noPush) {
    const push = git(['push', '-f', 'origin', branch])
    if (push.status !== 0) {
      console.error(`publish-git: 推送 ${branch} 失败`)
      process.exit(1)
    }
  } else {
    console.log(`  (--no-push) 本地分支 ${branch} 已就绪，未推送`)
  }

  // 3) 可选版本标签
  if (flags.tag) {
    const tag = `${pkg}@${pkgJson.version}`
    git(['tag', '-f', tag, branch])
    if (!flags.noPush) {
      const pushTag = git(['push', '-f', 'origin', tag])
      if (pushTag.status !== 0) {
        console.error(`publish-git: 推送标签 ${tag} 失败`)
        process.exit(1)
      }
    }
  }
}

console.log('\n发布完成。安装：')
for (const pkg of packages) {
  const spec = installSpec ? `${installSpec}#release/${pkg}` : `git+<origin-url>#release/${pkg}`
  console.log(`  dsh plugin --profile web add '${spec}'`)
}
if (flags.tag) {
  console.log('\n固定版本安装（--tag 产物）：')
  for (const pkg of packages) {
    const ver = JSON.parse(
      readFileSync(join(ROOT, 'packages', pkg, 'package.json'), 'utf8'),
    ).version
    const spec = installSpec ? `${installSpec}#${pkg}@${ver}` : `git+<origin-url>#${pkg}@${ver}`
    console.log(`  dsh plugin --profile web add '${spec}'`)
  }
}
