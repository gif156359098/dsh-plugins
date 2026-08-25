import { defineConfig } from 'vitest/config'

// CSS Modules 在测试中产出类名映射并注入 jsdom：组件测试 import styles 后，
// styles.rail 与渲染出的 className 一致。
export default defineConfig({
  test: {
    css: { include: [/\.(module\.)?css$/] },
  },
})
