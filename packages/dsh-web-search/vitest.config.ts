import { defineConfig } from 'vitest/config'
import { primitivesClientAlias } from '../../scripts/lib/vitest-primitives.mjs'

const primitives = primitivesClientAlias()

// CSS Modules / 普通 CSS 在测试中产出类名映射（.module.css）并注入 jsdom：
// 组件测试 import styles 后，styles.header 与渲染出的 className 一致。
export default defineConfig({
  resolve: { alias: primitives.alias },
  // 官方 primitives 的 TS 源码只写 JSX（构建期 --jsx=automatic），测试期要让
  // esbuild 同样走 automatic runtime，否则 node_modules 里的 .tsx 被按经典模式
  // 转译成 React.createElement → 报 `ReferenceError: React is not defined`。
  esbuild: { jsx: 'automatic' },
  test: {
    css: { include: [/\.(module\.)?css$/] },
    // 官方 primitives 0.3.0 起只有 `/client` 有组件，且那是浏览器 loader bundle；
    // 测试期 alias 到官方源码（见 scripts/lib/vitest-primitives.mjs）。
    server: { deps: { inline: primitives.inline } },
  },
})
