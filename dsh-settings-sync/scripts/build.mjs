import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import {
  writeFileSync,
  readFileSync,
  renameSync,
  unlinkSync,
  readdirSync,
  existsSync,
} from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))

// NOTE: the sandbox forbids child processes that communicate over stdio pipes,
// so the esbuild JS API (which runs a binary service over pipes) cannot be used
// here. The build therefore shells out to the esbuild CLI binary with
// stdio: "inherit", which the sandbox permits; outputs are written to disk and
// then wrapped. Override the binary path with ESBUILD_BINARY_PATH if needed.

// Locate the platform-specific esbuild binary package (an optional dependency
// of esbuild). Resolving through require keeps working across nodeLinker
// layouts (hoisted workspace root or the package's own node_modules).
const require = createRequire(import.meta.url)

// pnpm keeps the virtual store (node_modules/.pnpm) at the workspace root;
// a standalone package has it inside its own node_modules. Walk up from ROOT.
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
  const pkgName = `@esbuild/${process.platform}-${process.arch}`
  const rel = process.platform === 'win32' ? 'esbuild.exe' : join('bin', 'esbuild')
  try {
    return join(dirname(require.resolve(pkgName + '/package.json')), rel)
  } catch (err) {
    // pnpm isolated layout (default nodeLinker): transitive optional deps are
    // not symlinked at the package's top-level node_modules — only inside
    // node_modules/.pnpm. In a pnpm workspace the virtual store lives at the
    // workspace root, so walk up from ROOT to find it.
    const pnpmRoot = findPnpmRoot()
    const prefix = pkgName.replace('/', '+') + '@'
    // Prefer the binary matching the exact esbuild version this package
    // resolves to (the optional platform package and the main esbuild package
    // must stay in sync); fall back to the newest candidate otherwise.
    let want = null
    try {
      want = '@' + JSON.parse(readFileSync(require.resolve('esbuild/package.json'), 'utf8')).version
    } catch {
      /* esbuild not resolvable here: use the newest candidate */
    }
    let candidates = []
    try {
      candidates = readdirSync(pnpmRoot).filter((name) => name.startsWith(prefix))
    } catch {
      /* pnpmRoot missing: fall through to the error below */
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
const EXTERNAL = ['@deepseek-ai/*', 'react', 'react/*', 'react-dom', 'react-dom/*']

function runEsbuild(args) {
  const res = spawnSync(ESBUILD, args, { stdio: 'inherit' })
  if (res.error) throw res.error
  if (res.status !== 0) process.exit(res.status ?? 1)
}

// host half: node ESM
//
// The cordis plugin loader imports host bundles as native ESM. Bundled CJS
// dependencies (e.g. cross-spawn inside @modelcontextprotocol/sdk) call
// require() on Node builtins; esbuild rewrites those to a __require helper
// that needs a real require. In native ESM there is no global require, so the
// helper throws "Dynamic require of ... is not supported" and the whole plugin
// tree fails to load (DSH 0.1.1-rc.2 loader). This banner installs one.
const HOST_BANNER =
  "import { createRequire as __dshCreateRequire } from 'node:module';\n" +
  'const require = __dshCreateRequire(import.meta.url);\n'
runEsbuild([
  join(ROOT, 'src/index.ts'),
  '--bundle',
  '--platform=node',
  '--format=esm',
  '--target=node20',
  '--banner:js=' + HOST_BANNER,
  ...EXTERNAL.flatMap((e) => ['--external:' + e]),
  '--sourcemap',
  '--outfile=' + join(ROOT, 'lib/index.js'),
  '--log-level=info',
])

// client half: CJS bundle wrapped into the module-loader format
const raw = join(ROOT, 'lib/client.raw.js')
runEsbuild([
  join(ROOT, 'src/client/index.ts'),
  '--bundle',
  '--platform=browser',
  '--format=cjs',
  // automatic JSX runtime: emitted JSX imports react/jsx-runtime (external,
  // resolved by the loader's static table) instead of a bare React global.
  '--jsx=automatic',
  ...EXTERNAL.flatMap((e) => ['--external:' + e]),
  '--sourcemap',
  '--outfile=' + raw,
  '--log-level=error',
])
const code = readFileSync(raw, 'utf8')
unlinkSync(raw)
renameSync(raw + '.map', join(ROOT, 'lib/client.js.map'))
const wrapped =
  'window.__ModuleLoader__.load({\n\tid: ' +
  JSON.stringify(pkg.name) +
  ',\n\tfactory: (require) => {\n\t\tvar module = { exports: {} };\n\t\tvar exports = module.exports;\n' +
  code +
  '\n\t\treturn module.exports;\n\t}\n});\n'
writeFileSync(join(ROOT, 'lib/client.js'), wrapped + '//# sourceMappingURL=client.js.map\n')
console.log('built lib/index.js + lib/client.js (dsh-settings-sync)')
