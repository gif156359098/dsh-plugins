import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { SettingsScope } from '@deepseek-ai/dsh-client-ui-settings/client'
// 类型级 import：把各包对 cordis Context / SlotMap 的 declare module 合并拉进本包程序。
// ctx.locale ← dsh-client-locale；ctx.slots ← dsh-client-ui-renderer；
// ctx.settingsScope ← dsh-client-ui-settings；ctx.sessions ← dsh-api-session-controller。
// 删除任一都会让对应 ctx.* 属性/插槽键的类型检查失败。
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 类型级 import：拉入 declare module 增强（见上），构建时被 esbuild 擦除
import type { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 同上：声明 Context.settingsScope
import type { SettingsScopeBinder } from '@deepseek-ai/dsh-client-ui-settings/client'
// 类型级 import：声明 SlotMap['plugins.bundle.config']（0.1.6-alpha.2 起插件配置的落点）
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
// 类型级 import：声明 SlotMap['conversation.session.header.utilities']（本插件挂探针的会话级槽位）
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
// 类型级 import：声明 ctx.sessions 与 SessionId 品牌类型
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import { installDragFreeze } from './drag-freeze.js'
import { SettingsCard } from './SettingsCard.js'
import { createSessionProbe } from './SessionProbe.js'
import { DEFAULT_SETTINGS, parseFoldSettings, type FoldSettings } from './settings.js'
import { NS, en, zh } from './locales.js'

/** 组合包名：`plugins.bundle.config` 的键（本包在 profile 的 dsh.profile.bundles 里）。 */
export const PKG = '@gif156359098/dsh-turn-fold'

export const inject = ['slots', 'locale', 'settingsScope', 'sessions']

/**
 * dsh-turn-fold（重写版）：长会话的窗口策略。
 *
 * 全部走官方 API 与官方扩展点：
 * - 当前会话身份来自官方会话级标准 props（`conversation.session.header.corner` 的空占位）；
 * - 续页优先**触发官方「加载更早」按钮**（等价用户点击，复用官方 key 锚定与滚动补偿），
 *   按钮不可用时回退 `session.loadOlder()`；
 * - 回收调用 `session.resync()`（官方语义：丢弃已加载事件窗口并从尾部重新打开）。
 *
 * 不修改任何官方 DOM 结构、不注入样式、不包装官方对象方法。
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-turn-fold: dictionaries')
  const t = ctx.locale.bind(NS) as (key: string) => string
  const scope = ctx.settingsScope.bind({ namespace: NS })

  // 设置就绪 → 解析后的快照；未就绪（loading/unavailable）→ schema 默认值
  let config: FoldSettings = { ...DEFAULT_SETTINGS }
  const refresh = (): void => {
    const state = scope.getSnapshot()
    if (state.status !== 'ready' || state.value === undefined) return
    config = parseFoldSettings(state.value)
  }
  refresh()
  ctx.effect(() => scope.subscribe(refresh), 'dsh-turn-fold: settings sync')

  // 拖拽尺寸手柄期间冻结正文重排（默认关闭，见 drag-freeze.ts 顶部注释）。
  // 每帧 resize 都会让官方框架重渲染，而流式输出是同步优先级 ⇒ 拖拽时正文不重排可显著减压。
  // 无 DOM 环境（单测 / 宿主侧加载）直接跳过：客户端插件只在浏览器里跑，这里只为健壮性
  if (typeof document !== 'undefined') {
    const dragFreeze = installDragFreeze(document, {
      enabled: () => config.enabled && config.dragFreeze,
      log: (message) => console.debug('[dsh-turn-fold] ' + message),
    })
    ctx.effect(() => () => dragFreeze.dispose(), 'dsh-turn-fold: drag freeze')
  }

  // 配置表单：侧栏「插件」页的组合包页面（键 = 组合包名）
  ctx.slots.inject('plugins.bundle.config', () =>
    ctx.slots.register(
      {
        name: 'plugins.bundle.config',
        key: PKG,
        locale: NS,
        // 显式返回注解：无上下文字面量类型时对象字面量会被拓宽，导致组件 props 不匹配
        inject: (): { scope: SettingsScope<unknown>; t: (key: string) => string } => ({ scope, t }),
      },
      SettingsCard,
    ),
  )

  // 会话探针：挂在**列表型**会话槽位（single 槽位的 header.corner 已被官方占用，
  // 再注册会抛 "single slot ... already has a registration"）。列表槽位可多占位，
  // occupant 渲染 null ⇒ 不产生任何 UI。
  ctx.slots.inject('conversation.session.header.utilities', () =>
    ctx.slots.register(
      // 列表槽位的 occupant 需要稳定 id（keyed/list 注册项契约）
      { name: 'conversation.session.header.utilities', id: 'session-window-probe', locale: NS },
      createSessionProbe({
        sessions: ctx.sessions,
        settings: () => config,
        log: (message, detail) => console.debug('[dsh-turn-fold] ' + message, detail ?? ''),
      }),
    ),
  )
}
