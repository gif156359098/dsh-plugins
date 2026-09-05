import type { Context as ClientContext } from '@deepseek-ai/cordis'

export const inject: string[] = ['slots', 'locale', 'sessions', 'workspaces']

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 占位空壳：ctx 于 Task 7 实装时使用（届时删除本行）
export function apply(ctx: ClientContext): void {
  // Task 7 起：locale 注册 + 菜单注入器装配
}
