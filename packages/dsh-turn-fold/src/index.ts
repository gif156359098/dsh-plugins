import { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-settings'

export const name = 'dsh-turn-fold'

/** Settings namespace for the long-session window policy. */
export const NS = 'turn-fold'

/**
 * Composition schema.
 *
 * 本插件解决**长会话卡死**与**历史翻页体验**两件事，全部走官方 API：
 * - `autoLoadOlder`：滚动接近顶部时自动加载更早历史（优先触发官方「加载更早」
 *   按钮以复用官方滚动锚定），用户不再需要手动翻页；
 * - `recycle`：停留在最新内容且空闲一段时间后调用会话的 `resync()`，把已加载
 *   窗口收回尾部一页（释放事件窗口与投影内存），向上滚动时会自动补回；
 * - 折叠本身由官方在长会话中默认开启（配合 scripts/dsh-local-patches.mjs 的
 *   fold-gate 补丁；折叠内容以 hidden 状态不参与绘制，不产生冻结压力）。
 */
export const Config = z.object({
  enabled: z.boolean().default(true),
  autoLoadOlder: z.boolean().default(true),
  /** 距已加载内容顶部多少屏内触发自动续页。 */
  loadTriggerScreens: z.natural().max(20).default(2),
  recycle: z.boolean().default(true),
  /** 停留在底部且无操作多久后回收（秒）。 */
  recycleDelaySeconds: z.natural().max(3600).default(90),
  /**
   * 拖拽尺寸手柄期间冻结会话正文重排（默认关闭）。
   * 官方每个拖拽帧都会经 ResizeObserver → setViewportWidth 重渲染整个框架，而流式输出
   * 是同步优先级，二者叠加会抢主线程；打开后拖拽期间正文不重排，松手一次性重排。
   */
  dragFreeze: z.boolean().default(false),
})

/**
 * Resolved config shape (schema output type).
 * NOTE: schemastery 3.18.x exposes no `z.infer` (TS2702), so this mirrors the
 * other plugins in this repo: a structural interface kept in sync with `Config`.
 */
export interface TurnFoldConfig {
  enabled: boolean
  autoLoadOlder: boolean
  loadTriggerScreens: number
  recycle: boolean
  recycleDelaySeconds: number
  dragFreeze: boolean
}

export function apply(ctx: Context, config: TurnFoldConfig): void {
  // Canonical optional-settings wiring (same as dsh-turn-status / dsh-at-file):
  // settings 是异步可用的 service，直接 ctx.settings 访问会因未声明 inject 报错；
  // ctx.inject 的回调在 settings 就绪后执行，与插件加载时序无关。
  ctx.inject(['settings'], (settingsCtx) => {
    settingsCtx.settings.installSection(ctx, NS, Config, config, {
      setSource: () => {},
      onChange: () => {},
    })
  })
}
