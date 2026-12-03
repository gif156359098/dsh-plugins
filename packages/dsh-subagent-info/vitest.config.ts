import { defineConfig } from 'vitest/config'

// 测试只覆盖纯函数（模型文案 / 目录派生 / 时长与 token 格式化），不 import 任何
// 官方客户端包（只取类型），因此无需 inline、也无需处理 CSS。
export default defineConfig({
  test: {
    environment: 'node',
  },
})
