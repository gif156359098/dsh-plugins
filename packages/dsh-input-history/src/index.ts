import type { Context } from '@deepseek-ai/cordis'
import { dshInputHistoryProjection, type ProjectionDefinitionLike } from './projection.js'

export const name = 'dsh-input-history'
export const inject = ['sessionProjections']

/**
 * projection 服务上下文的最小运行时形状（duck-type）。
 * dsh-session-projection 根模块会把 host 侧 Context 声明连入 tsc 程序、覆盖 client 的
 * ctx.sessions 类型（见 projection.ts 的 ProjectionDefinitionLike 注释），此处同样经
 * duck 形状规避，不 import 官方根类型。
 */
interface ProjectionContextLike {
  sessionProjections: {
    register<S>(definition: ProjectionDefinitionLike<string, S>): unknown
  }
}

export function apply(ctx: Context): void {
  // 自定义会话投影：host 全量 fold 用户输入完整文本（dshInputHistory），经会话投影
  // seam 送达 client（tail page 的 projections 块 seed + 控制流帧 higher-seq-wins 更新）。
  // sessionProjections 是异步可用 service——经 ctx.inject 注册（软件包缺席/未装配时跳过，
  // 不影响其余功能；client 侧投影缺席自动降级为既有窗口/预览路径）。
  ctx.inject(['sessionProjections'], (projectionCtx) => {
    // cordis inject 回调按 Plugin.Function<void> 推断 ctx 参数为 Context；因未引入官方根
    // 模块（见 ProjectionDefinitionLike 注释），此处断言为投影注册表运行时形状。
    ;(projectionCtx as unknown as ProjectionContextLike).sessionProjections.register(
      dshInputHistoryProjection,
    )
  })
}
