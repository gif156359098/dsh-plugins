/**
 * dsh-subagent-info host 半。
 *
 * 本插件的全部行为都在浏览器端：用更低 priority 顶替官方的子智能体 section、
 * 面包屑切换器与只读底栏，在它们原有的呈现里补一行「模型名 · 推理等级」。
 * host 半没有装配动作与设置项。
 */
import type { Context } from '@deepseek-ai/cordis'

export const name = 'dsh-subagent-info'

/**
 * host 半没有装配动作。
 * @param _ctx - host Context（保留签名）。
 */
export function apply(_ctx: Context): void {
  void _ctx
}
