// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { compileCssModule } from '../scripts/css-modules.mjs'

const PKG = '@gif156359098/dsh-turn-status'
const SRC = `.dts-card {
  list-style: none;
  border: 1px solid var(--dsw-alias-border-l2);
}
.dts-save:disabled {
  opacity: 0.4;
  cursor: default;
}`

function compile(over = {}) {
  return compileCssModule({ source: SRC, pkgId: PKG, fileId: 'card.module.css', ...over })
}

describe('compileCssModule', () => {
  it('输出 data-plugin-css 去重注入代码与 pkg/basename 格式 tagId', () => {
    const out = compile()
    expect(out).toContain('style[data-plugin-css=')
    expect(out).toContain(JSON.stringify(PKG + '/card.module.css'))
    expect(out).toContain('tag.dataset.plugin = ' + JSON.stringify(PKG))
    expect(out).toContain('document.createElement("style")')
  })
  it('保留官方 design token，minify 压缩', () => {
    const out = compile()
    expect(out).toContain('var(--dsw-alias-border-l2)')
    // 生成代码为多行（语句 \n 分隔 + 2 空格缩进，同官方 dsh-css 输出）；minify 语义落在 CSS 字符串本身
    expect(out.split('\n').length).toBeLessThan(20)
    const cssLine = out.split('\n').find((l) => l.startsWith('const css = ')) ?? ''
    expect(cssLine).not.toContain('  ')
  })
  it('类名映射为 <6位哈希>_<local> 且键完整', () => {
    const out = compile()
    expect(out).toMatch(/"dts-card":"[A-Za-z0-9_-]{6,8}_dts-card"/)
    expect(out).toMatch(/"dts-save":"[A-Za-z0-9_-]{6,8}_dts-save"/)
  })
  it('空规则被 minify 移除且不进映射（标记类名不可用占位规则）', () => {
    const out = compileCssModule({
      source: `.dts-marker {}\n.dts-card { color: red }`,
      pkgId: PKG,
      fileId: 'card.module.css',
    })
    expect(out).not.toContain('dts-marker')
    expect(out).not.toMatch(/"marker"/)
  })
  it('modules: false 时仅注入无映射（推广阶段 fold-bar 全局样式用）', () => {
    const out = compile({ fileId: 'fold-bar.css', modules: false })
    expect(out).toContain('document.createElement("style")')
    expect(out).toContain('export default {}')
    expect(out).not.toContain('"dts-card"')
  })
  it('非法 CSS 抛错（构建快速失败）', () => {
    // lightningcss 1.33 容忍「空的不闭合块」（.dts-card { 会被静默丢弃），用真实语法错误验证抛错
    expect(() => compile({ source: '.dts-card { color' })).toThrow()
  })
})
