/**
 * vitest 用的官方 primitives 入口。
 *
 * 0.3.0 起 `@deepseek-ai/dsh-client-ui-primitives` 的包根只有 Host 的 `apply`，
 * 组件全在 `/client`（lib/client.js）—— 那是浏览器 loader bundle，首行就要求
 * `window.__ModuleLoader__.load(...)`，Node/vitest 里直接 import 会抛
 * `Cannot read properties of undefined (reading 'load')`。
 *
 * 官方发布里带完整 `src/`（package.json files 含 src），因此测试期把 `/client`
 * alias 到 `src/client/index.ts`：Vite 按普通源码编译（JSX + .module.css 走同一套
 * 管线），组件行为与浏览器一致，且不依赖 loader 运行时。
 *
 * `inline` 必须覆盖 alias 后的真实路径（.pnpm 里带 node_modules 段，默认被
 * externalize，交给 Node 原生 ESM 会撞 .css 与 TS 语法）。
 */
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const PRIMITIVES = '@deepseek-ai/dsh-client-ui-primitives'

/** 官方 primitives 的 TS 源码入口绝对路径。 */
export function primitivesClientSource() {
  const require = createRequire(import.meta.url)
  const manifest = require.resolve(`${PRIMITIVES}/package.json`)
  return join(dirname(manifest), 'src', 'client', 'index.ts')
}

/** vitest 配置片段：把 `/client` 指到源码，并 inline 该包。 */
export function primitivesClientAlias() {
  return {
    alias: [{ find: `${PRIMITIVES}/client`, replacement: primitivesClientSource() }],
    inline: [/@deepseek-ai[\\/]dsh-client-ui-primitives/],
  }
}