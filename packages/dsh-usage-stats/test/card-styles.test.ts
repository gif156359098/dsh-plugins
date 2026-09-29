// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// token 红线断言直接读 .module.css 源文件：构建期 lightningcss 只做哈希
// scoping 与压缩，不改变声明内容；注入幂等由 scripts/css-modules.mjs 的
// compileCssModule 保证（试点插件已有单测覆盖），此处不再断言注入 DOM。
const readCss = (name: string): string =>
  readFileSync(new URL('../src/client/' + name, import.meta.url), 'utf8')

// P4：charts.module.css 随 recharts 一并删除；配置表单仍是官方 token 的守卫对象。
const allCss = () =>
  ['usage-card', 'trigger', 'dashboard'].map((n) => readCss(n + '.module.css')).join('\n')

/** P3/P4 新增的统计页样式（走自有 --tt-* 视觉系统，不守官方 token）。 */
const STATS_CSS = [
  'theme.css',
  'tabs/tab-bar.module.css',
  'tabs/overview.module.css',
  'tabs/sessions.module.css',
  'tabs/projects.module.css',
  'tabs/detail.module.css',
  'viz/trend.module.css',
  'viz/composition-bar.module.css',
]

describe('样式 token 红线（.module.css 源文件）', () => {
  it('表单错误态用官方 token（保存失败 label-error / 字段校验 state-error-primary）', () => {
    const text = allCss()
    // 官方 PluginConfigForm.failed 用 label-error，fields.invalid 用 state-error-primary
    // （0.1.6-alpha.2 起 state-error-primary 是新基准，不再是禁用 token）
    expect(text).toContain('var(--dsw-alias-label-error)')
    expect(readCss('usage-card.module.css')).toContain('var(--dsw-alias-state-error-primary)')
  })
  it('表单外壳保持在官方 PluginConfigForm 基准上（0.1.6-alpha.2 已删卡片外壳）', () => {
    const css = readCss('usage-card.module.css')
    expect(css).toContain('.form')
    expect(css).toContain('.footer')
    expect(css).toContain('padding-top: 16px')
    expect(css).toContain('background: var(--dsw-alias-label-primary)')
    // 回归守卫：官方 PluginCard.module.css 随 alpha.2 删除，卡片外壳 / 折叠头 /
    // 「放弃修改」控件都不得回到设置表单里
    expect(css).not.toContain('.card')
    expect(css).not.toContain('.discard')
  })
  it('全屏 overlay 让出 Desktop 窗口 chrome（Windows 40px 标题栏 / macOS 红绿灯）', () => {
    const css = readCss('dashboard.module.css')
    // 症状：官方 Desktop 客户端里「用量统计」标题压住「应用/编辑」菜单条、刷新/关闭按钮钻进
    // 最小化/最大化/关闭底下。根因：preload 的菜单条是 fixed z-index 1100、窗口控件由 Electron
    // 绘制，二者都浮在 dashboard（fixed inset:0，z-index 1000）之上。
    // 规则：与官方全屏 overlay（ui-settings-account 的 PlatformOverlay）同构 —— 用
    // [data-windows-titlebar] + 该高度变量让位（普通 Web 无此标记，规则不生效）。
    expect(css).toContain(':global(html[data-windows-titlebar]) .dashboard')
    expect(css).toContain('padding-top: var(--dsh-windows-titlebar-height, 40px)')
    // header 即拖拽面，其中的按钮必须排除，否则点按会变成拖窗口
    expect(css).toContain('-webkit-app-region: drag')
    expect(css).toContain(':global(html[data-windows-titlebar]) .head button')
    expect(css).toContain('-webkit-app-region: no-drag')
    // macOS：hiddenInset 红绿灯固定在左上角，标题要避开（preload 只设 data-platform）
    expect(css).toContain(":global(html[data-platform='darwin']) .head")
  })
  it('热力图与统计页同色系（emerald），不再回退到旧图表的冷蓝', () => {
    const css = readCss('dashboard.module.css')
    // P4 收尾：峰/闲胶囊已删（与 hero 的峰谷拆分重复），热力图改跟 theme.css 的 emerald 走。
    // 这条守卫换成"别再回到冷蓝"，因为整页只有热力图曾经是蓝的，看起来像两套设计拼的。
    expect(css).toMatch(/--ust-heat-4:\s*rgb\(16 185 129/)
    expect(css).not.toMatch(/--ust-heat-4:\s*rgb\(65 118 230/)
    expect(css).not.toMatch(/--ust-heat-4:\s*rgb\(93 139 235/)
  })
  it('统计页样式只用 --tt-* 自定义 token，不散落硬编码色', () => {
    // 硬编码色只允许出现在 theme.css 的 token 定义处（下面单独断言），
    // 其余统计页样式一律 var(--tt-*)。
    for (const name of STATS_CSS.filter((n) => n !== 'theme.css')) {
      const css = readCss(name)
      expect(css, name + ' 出现硬编码 hex').not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
      expect(css, name + ' 出现硬编码 rgb()').not.toMatch(/\brgba?\(\s*\d/)
    }
  })
  it('theme.css 明暗两套 token 齐全且不靠 prefers-color-scheme', () => {
    const css = readCss('theme.css').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(css).toContain('--tt-brand:')
    expect(css).toContain('body[data-ds-dark-theme]')
    expect(css).not.toContain('prefers-color-scheme')
  })
})
