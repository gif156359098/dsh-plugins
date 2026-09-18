import { defineConfig } from 'vitest/config'

// CSS Modules / 普通 CSS 在测试中产出类名映射（.module.css）并注入 jsdom：
// 组件测试 import styles 后，styles.header 与渲染出的 className 一致。
//
// 官方 primitives 自带 .module.css（如 StateDot.module.css），而依赖默认被 Vite
// externalize、交给 Node 原生 ESM 加载 → Unknown file extension ".css"。把官方
// client-ui 包 inline 进 Vite 管线，它们的 CSS 才会走同一套处理。
export default defineConfig({
  test: {
    css: { include: [/\.(module\.)?css$/] },
    server: { deps: { inline: ['@deepseek-ai/dsh-client-ui-primitives'] } },
  },
})
