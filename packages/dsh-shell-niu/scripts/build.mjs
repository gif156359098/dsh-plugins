import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)

// pnpm 虚拟存储位于工作区根；从包目录逐级向上寻找，兼容独立安装。
function findPnpmRoot() {
  let dir = ROOT
  for (;;) {
    const candidate = join(dir, 'node_modules', '.pnpm')
    if (existsSync(candidate)) return candidate
    const parent = dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

// 与 dsh-fastsh 一致：直接调用 esbuild CLI 平台二进制，避免经 stdio 管道启动 esbuild 服务。
function resolveEsbuildBinary() {
  const pkgName = `@esbuild/${process.platform}-${process.arch}`
  const rel = process.platform === 'win32' ? 'esbuild.exe' : join('bin', 'esbuild')
  try {
    return join(dirname(require.resolve(pkgName + '/package.json')), rel)
  } catch (err) {
    const pnpmRoot = findPnpmRoot()
    const prefix = pkgName.replace('/', '+') + '@'
    let want = null
    try {
      want = '@' + JSON.parse(readFileSync(require.resolve('esbuild/package.json'), 'utf8')).version
    } catch {
      /* 忽略：回退到最新候选 */
    }
    let candidates = []
    try {
      candidates = readdirSync(pnpmRoot).filter((name) => name.startsWith(prefix))
    } catch {
      /* pnpmRoot 缺失：走下方错误 */
    }
    const pick = want ? candidates.find((name) => name.endsWith(want)) : undefined
    const found = pick ?? [...candidates].sort().reverse()[0]
    if (found !== undefined) {
      const dir = join(pnpmRoot, found, 'node_modules', pkgName)
      if (existsSync(join(dir, rel))) return join(dir, rel)
    }
    throw new Error(
      `Cannot locate the esbuild binary package "${pkgName}". Set ESBUILD_BINARY_PATH to the esbuild CLI binary. (${err.message})`,
    )
  }
}

const ESBUILD = process.env.ESBUILD_BINARY_PATH || resolveEsbuildBinary()
const EXTERNAL = ['@deepseek-ai/*']

const libDir = join(ROOT, 'lib')
mkdirSync(libDir, { recursive: true })

// index.js 是插件公开入口；detect.js 供 scripts/verify-niu.mjs 在构建后直接复用探测逻辑。
const entries = [
  ['src/index.ts', 'lib/index.js'],
  ['src/detect.ts', 'lib/detect.js'],
]
for (const [input, output] of entries) {
  const res = spawnSync(
    ESBUILD,
    [
      join(ROOT, input),
      '--bundle',
      '--platform=node',
      '--format=esm',
      '--target=node20',
      ...EXTERNAL.flatMap((entry) => ['--external:' + entry]),
      '--sourcemap',
      '--outfile=' + join(ROOT, output),
      '--log-level=info',
    ],
    { stdio: 'inherit' },
  )
  if (res.error) throw res.error
  if (res.status !== 0) process.exit(res.status ?? 1)
  console.log(`built ${output}`)
}
