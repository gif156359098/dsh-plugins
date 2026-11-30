/**
 * dsh-model-seat host 半。
 *
 * 本插件的行为全在浏览器端（遮蔽官方 conversation.input.model 座位并重画模型 /
 * 推理等级 / 团队协作三件套；三条斜杠命令也在 client 半补齐，见
 * client/commands.ts——host 命令描述符没有 icon 字段，菜单图标只能由客户端贡献带）。
 * host 半只负责一件事：组合层设置 schema（三个控件的排列顺序，见 Config）。
 */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { markVolatile } from './volatile-field.js'

export const name = 'dsh-model-seat'

/**
 * 组合层设置：三个控件的排列顺序。
 *
 * - **顺序就是数组本身**（控件 id 的一个排列）：这样「两位都是第 1 名」这种
 *   自相矛盾的状态根本表达不出来，客户端只需 normalizeOrder() 一次清洗。
 * - 默认值 = 官方原生渲染顺序（模型 → 推理等级 → 团队协作）。
 * - 字段**必须**带 volatile 标记：0.1.7 官方设置只收集 volatile 字段，否则整条
 *   描述符被丢弃、插件页恒显示「不可配置」（静默、无异常、typecheck 不报）。
 *   标记走 markVolatile() 而不是裸 .volatile()：宿主 schemastery < 3.18.3
 *   没有该方法，裸调用会在**模块顶层**抛错把整个插件炸成 "failed to import"。
 *
 * namespace 由官方 Loader 取 profile 插件条目 id（= cordis.patch.yml 的行 id
 * dsh-model-seat），客户端用 ctx.configForms.get('dsh-model-seat') 读，
 * 二者都不是包名——**不能从包名推导**。
 */
export const Config = z.object({
  order: markVolatile(z.array(z.string()).default(['model', 'effort', 'team'])),
})

/**
 * host 半没有装配动作：Schema 由 Loader 读取，其余能力都在浏览器端。
 * @param _ctx - host Context（保留签名以便以后接线）。
 */
export function apply(_ctx: Context): void {
  void _ctx
}
