import { defineConfig } from 'vitest/config'
import { primitivesClientAlias } from '../../scripts/lib/vitest-primitives.mjs'

const primitives = primitivesClientAlias()

// CSS Modules 在测试中产出类名映射并注入 jsdom：组件测试 import styles 后，
// styles.form 与渲染出的 className 一致。
export default defineConfig({
  resolve: { alias: primitives.alias },
  esbuild: { jsx: 'automatic' },
  test: {
    css: { include: [/\.(module\.)?css$/] },
    server: { deps: { inline: primitives.inline } },
  },
})
