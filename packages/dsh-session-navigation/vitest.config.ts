import { defineConfig } from 'vitest/config'

// 本包测试只覆盖纯模型、样式与字典，不渲染官方 primitives，无需 inline CSS 依赖。
export default defineConfig({
  test: { environment: 'node' },
})
