import { defineConfig } from 'vitest/config'
import { primitivesClientAlias } from '../../scripts/lib/vitest-primitives.mjs'

const primitives = primitivesClientAlias()

// 官方 primitives 自带 .module.css，CSS Modules 需在测试中产出类名映射并注入 jsdom。
// 本包 0.1.7-alpha.1 起 import primitives（settings-card 改用官方 SettingsForm）。
//
// 0.3.0 起 primitives 只有 `/client` 有组件，且那是浏览器 loader bundle（首行就要
// window.__ModuleLoader__）；测试期 alias 到官方源码，并把该包 inline 进 Vite 管线。
// .tsx 必须在 automatic JSX 下转译（官方源码不写 React 导入）。
export default defineConfig({
  resolve: { alias: primitives.alias },
  esbuild: { jsx: 'automatic' },
  test: {
    css: { include: [/\.(module\.)?css$/] },
    server: { deps: { inline: primitives.inline } },
  },
})
