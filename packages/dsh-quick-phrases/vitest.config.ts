import { defineConfig } from 'vitest/config'

// CSS Modules / 普通 CSS 在测试中产出类名映射（.module.css）并注入 jsdom：
// 组件测试 import styles 后，styles.form 与渲染出的 className 一致。
//
// 官方 primitives 自带 .module.css（如 StateDot.module.css），而依赖默认被 Vite
// externalize、交给 Node 原生 ESM 加载 → Unknown file extension ".css"。把用到的
// 官方包 inline 进 Vite 管线，它们的 CSS 才会走同一套处理。
// 只列实际用到的包：宽匹配（/@deepseek-ai\/dsh-client-ui-/）会把整条官方 UI 依赖链
// 拉进 transform，实测能把别的包的 5s 超时用例压爆（dsh-settings-sync 连续 2 次各挂 2 例）。
//
// 本包 0.1.7-alpha.1 起才 import primitives（settings-card 改用官方 SettingsForm），
// 故此前没有本文件。
export default defineConfig({
  test: {
    css: { include: [/\.(module\.)?css$/] },
    server: { deps: { inline: ['@deepseek-ai/dsh-client-ui-primitives'] } },
  },
})
