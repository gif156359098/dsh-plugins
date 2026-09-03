import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { readdirSync, existsSync, rmSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)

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

function resolveEsbuildBinary() {
  const pkgName = '@esbuild/' + process.platform + '-' + process.arch
  const rel = process.platform === 'win32' ? 'esbuild.exe' : join('bin', 'esbuild')
  try {
    return join(dirname(require.resolve(pkgName + '/package.json')), rel)
  } catch {
    const pnpmRoot = findPnpmRoot()
    const prefix = pkgName.replace('/', '+') + '@'
    let candidates = []
    try {
      candidates = readdirSync(pnpmRoot).filter((n) => n.startsWith(prefix))
    } catch {
      /* fall through */
    }
    const found = [...candidates].sort().reverse()[0]
    if (found !== undefined) {
      const dir = join(pnpmRoot, found, 'node_modules', pkgName)
      if (existsSync(join(dir, rel))) return join(dir, rel)
    }
    throw new Error('Cannot locate esbuild binary; set ESBUILD_BINARY_PATH')
  }
}

const ESBUILD = process.env.ESBUILD_BINARY_PATH || resolveEsbuildBinary()
const EXTERNAL = ['@deepseek-ai/*']

rmSync(join(ROOT, 'lib'), { recursive: true, force: true })
const res = spawnSync(
  ESBUILD,
  [
    join(ROOT, 'src/index.ts'),
    '--bundle',
    '--platform=node',
    '--format=esm',
    '--target=node20',
    ...EXTERNAL.flatMap((e) => ['--external:' + e]),
    '--sourcemap',
    '--outfile=' + join(ROOT, 'lib/index.js'),
    '--log-level=info',
  ],
  { stdio: 'inherit' },
)
if (res.error) throw res.error
if (res.status !== 0) process.exit(res.status ?? 1)

// 类型声明：tsc emitDeclarationOnly（无 client 的纯 host 包）。
// 不经 npx（避免意外拉包）：解析本地 typescript 的 tsc 入口，node 直启。
const tscPath = require.resolve('typescript/bin/tsc')
const decl = spawnSync(
  process.execPath,
  [
    tscPath,
    join(ROOT, 'src/index.ts'),
    '--declaration',
    '--emitDeclarationOnly',
    '--outDir',
    join(ROOT, 'lib'),
    '--module',
    'esnext',
    '--moduleResolution',
    'bundler',
    '--target',
    'es2022',
    '--skipLibCheck',
    '--types',
    'node',
  ],
  { cwd: ROOT, stdio: 'inherit' },
)
if (decl.error) throw decl.error
if (decl.status !== 0) process.exit(decl.status ?? 1)
