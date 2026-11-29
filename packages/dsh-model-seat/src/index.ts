/**
 * dsh-model-seat host 半。
 *
 * 本插件全部行为在浏览器端（遮蔽 `conversation.input.model` 座位并重画
 * 模型 / 推理等级 / 团队协作三件套），不需要任何 host 侧路由或事件监听；
 * 保留 host 半是为了两件事：与仓库其余插件的双面包结构一致（`main` 指向
 * `lib/index.js`，profile 装载时不会因为缺 host 产物告警），以及承载
 * 配置中心的组合层 schema（见下）。
 */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { markVolatile } from './volatile-field.js'

export const name = 'dsh-model-seat'

/**
 * 组合层设置：三个控件的排列顺序。
 *
 * - **顺序就是数组本身**（控件 id 的一个排列）：这样"两位都是第 1 名"这种
 *   自相矛盾的状态根本表达不出来，客户端只需 `normalizeOrder()` 一次清洗。
 * - 默认值 = 官方原生渲染顺序（模型 → 推理等级 → 团队协作）。
 * - 字段**必须**带 volatile 标记：0.1.7 官方设置只收集 volatile 字段，否则整条
 *   描述符被丢弃、插件页恒显示「不可配置」（静默、无异常、typecheck 不报）。
 *   标记走 `markVolatile()` 而不是裸 `.volatile()`：宿主 schemastery < 3.18.3
 *   没有该方法，裸调用会在**模块顶层**抛错把整个插件炸成 "failed to import"。
 *
 * namespace 由官方 Loader 取 profile 插件条目 id（= `cordis.patch.yml` 的行 id
 * `dsh-model-seat`），客户端用 `ctx.configForms.get('dsh-model-seat')` 读，
 * 二者都不是包名——**不能从包名推导**。
 */
export const Config = z.object({
  order: markVolatile(z.array(z.string()).default(['model', 'effort', 'team'])),
})

/** 无 host 侧副作用；schema 由 Loader 自动收集（参数保留以对齐插件契约）。 */
export function apply(_ctx: Context): void {
  void _ctx
}
