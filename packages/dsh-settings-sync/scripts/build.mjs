import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import {
  cpSync,
  rmSync,
  writeFileSync,
  readFileSync,
  renameSync,
  unlinkSync,
  readdirSync,
  existsSync,
} from 'node:fs'
import { join, dirname, basename } from 'node:path'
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

// client half: CSS 编译 + 副本替换 + esbuild CLI 打包
// 官方在 tsdown 里用 dsh-css rollup 插件处理 .module.css（cssModules 哈希映射）
// 与普通 .css（cssModules:false 全局注入）；esbuild CLI 无插件机制（--alias:
// 实测拒绝相对路径 key），故先把 src/client 复制到 lib/.css-src 副本，把每个
// .css 编译为同名 .mjs，再把 import 路径字符串替换过去。
const { compileCssModule } = await import('./css-modules.mjs')
const CSS_BUILD = join(ROOT, 'lib', '.css-src')
rmSync(CSS_BUILD, { recursive: true, force: true })
cpSync(join(ROOT, 'src', 'client'), CSS_BUILD, { recursive: true })
const entries = readdirSync(CSS_BUILD, { recursive: true }).map((e) => join(CSS_BUILD, e))
const cssModules = []
for (const file of entries) {
  if (!/\.css$/.test(file)) continue
  const source = readFileSync(file, 'utf8')
  // .module.css → 官方同构类名映射；普通 .css → 全局注入（modules:false 分支，
  // 无映射，如 fold-bar 的 dtf-* 全局样式）。
  const out = compileCssModule({
    source,
    pkgId: pkg.name,
    fileId: basename(file),
    modules: file.endsWith('.module.css'),
  })
  writeFileSync(file + '.mjs', out)
  cssModules.push(file)
}
for (const file of entries) {
  if (!/\.(ts|tsx)$/.test(file)) continue
  let code = readFileSync(file, 'utf8')
  // 覆盖 from './x.css'（默认导入）与 import './x.css'（副作用导入）两种形式。
  code = code.replace(/((?:from|import)\s+['"])\.\/([^'"`]+\.css)(['"])/g, '$1./$2.mjs$3')
  writeFileSync(file, code)
}
// fail-fast：替换后若副本内仍有未处理的 .css import（../ 相对、模板字符串、
// 副作用/动态 import 等形式，含括号式动态 import），直接报错——否则 esbuild
// 会把 .css 静默按普通 CSS 打包，样式缺失到运行期才暴露（推广阶段防呆）。
// 跳过 .d.ts：css.d.ts 的 `declare module '*.css'` 是环境声明而非 import，
// esbuild 不参与依赖图、不会按 CSS 打包。
for (const file of entries) {
  if (!/\.(ts|tsx)$/.test(file) || file.endsWith('.d.ts')) continue
  const code = readFileSync(file, 'utf8')
  const m = code.match(/\.css(?!\.mjs)(['"`)])/)
  if (m) {
    throw new Error(
      `unhandled .css import in ${file}: 只支持 from './x.css' 直接相对形式（Task 3 硬约束）`,
    )
  }
}
// 未引用告警（不阻断）：编译出的 .mjs 未被任何组件 import 时提示（样式文件
// 漏接入，样式会静默失效），防推广阶段漏迁移。
const allCode = entries
  .filter((f) => /\.(ts|tsx)$/.test(f))
  .map((f) => readFileSync(f, 'utf8'))
  .join('\n')
for (const file of cssModules) {
  if (!allCode.includes(basename(file) + '.mjs')) {
    console.warn(`[css-modules] ${basename(file)} 未被任何组件 import（样式未生效）`)
  }
}
const raw = join(ROOT, 'lib', 'client.raw.js')
runEsbuild([
  join(CSS_BUILD, 'index.ts'),
  // 其余参数与现有一致：--bundle --platform=browser --format=cjs --jsx=automatic
  // --external 列表、--sourcemap、--outfile=raw、--log-level=error
  '--bundle',
  '--platform=browser',
  '--format=cjs',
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
console.log('built lib/index.js + lib/client.js')
