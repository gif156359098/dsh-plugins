import { defineConfig } from 'vitest/config'

// dsh-client-ui-primitives@0.1.2-alpha.4 起 lib 静态 import 24 个 .module.css：
// 依赖必须内联进 vite 转换管道（外部的 node_modules 走 Node ESM loader，
// 对 .css 直接抛 Unknown file extension），css include 再产出类名映射。
export default defineConfig({
  test: {
    server: {
      deps: {
        inline: ['@deepseek-ai/dsh-client-ui-primitives'],
      },
    },
    css: { include: [/\.(module\.)?css$/] },
  },
})
