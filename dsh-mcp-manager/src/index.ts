import { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'

export const name = 'dsh-mcp-manager'

export const Config = z.object({})

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 占位骨架：参数签名与最终实现一致，Task 7 装配时使用
export function apply(ctx: Context, config: Record<string, never>): void {
  // Task 7 装配 patch-store / status-tracker / test-runner / routes
}
