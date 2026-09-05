import { Context } from '@deepseek-ai/cordis'

export const name = 'dsh-session-tools'

/** 插件依赖的服务（Cordis inject 声明）。Task 3 补全。 */
export const inject: string[] = []

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 占位空壳：ctx 于 Task 3 实装时使用（届时删除本行）
export function apply(ctx: Context): void {
  // Task 3 起：webServer.register('/dsh-session-tools/ai-rename')
}
