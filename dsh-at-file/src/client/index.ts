import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
import { createFileSource } from './source.js'
import { WIDE_CHIP_FONT } from './chipFont.js'

// 注意：本插件没有可配置项（配置固定来自 patch 文件），因此不注册
// settings.plugin.item 卡片；设置命名空间仅由 host 半侧注册（allowlist 暴露，
// 无 UI 引用，无害）。
export const inject = ['inputTriggers', 'sessions']

export function apply(ctx: ClientContext): void {
  const inputTriggers = ctx.inputTriggers
  const source = createFileSource({ sessions: ctx.sessions })
  ctx.effect(() => inputTriggers.registerSource(source), 'dsh-at-file: @ source')
  // 加宽官方 chip 单元格（DshChipCell 同名 @font-face 后声明者生效）：
  // 本插件 client 在 conversation 之后加载，注入的 style 位于官方之后；
  // 输入/镜像/背板三层统一用加宽字体，光标与可见文本不错位。
  ctx.effect(() => {
    if (typeof document === 'undefined') return () => {}
    const id = 'dsh-at-file:chip-font'
    if (document.getElementById(id)) return () => {}
    const tag = document.createElement('style')
    tag.id = id
    tag.dataset.plugin = '@dsh-plugins/dsh-at-file'
    tag.textContent = `@font-face{font-family:DshChipCell;src:url(${WIDE_CHIP_FONT})format("truetype")}`
    document.head.appendChild(tag)
    return () => { document.getElementById(id)?.remove() }
  }, 'dsh-at-file: chip font override')
}
