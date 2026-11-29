import { defineConfig } from 'vitest/config'

// 官方 primitives 自带 .module.css，externalize 后 Node 原生 ESM 会报
// Unknown file extension ".css"；inline 收窄到实际用到的官方 UI 包。
export default defineConfig({
  test: {
    css: { include: [/\.(module\.)?css$/] },
    server: { deps: { inline: ['@deepseek-ai/dsh-client-ui-primitives'] } },
  },
})
