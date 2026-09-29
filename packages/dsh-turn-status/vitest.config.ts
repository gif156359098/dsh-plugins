import { defineConfig } from 'vitest/config'

// CSS Modules / 普通 CSS 在测试中产出类名映射（.module.css）并注入 jsdom：
// 组件测试 import styles 后，styles.header 与渲染出的 className 一致。
export default defineConfig({
  test: {
    css: { include: [/\.(module\.)?css$/] },
    // 官方 client-ui 包自带 `.module.css`：externalize 后交给 Node 原生 ESM 会报
    // `Unknown file extension ".css"`（2026-09-29 实渲染官方 TextShimmer 时首次触发，
    // 见 test/patcher-real-dom.test.tsx）。inline 必须**收窄到实际用到的包名** ——
    // 宽匹配 /@deepseek-ai\/dsh-client-ui-/ 会把整条依赖链塞进 Vite 管线、压爆其他用例。
    server: { deps: { inline: ['@deepseek-ai/dsh-client-ui-primitives'] } },
  },
})
