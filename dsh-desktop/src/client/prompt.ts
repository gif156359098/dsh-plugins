// 首次运行弹窗状态机（Task 5，brief Step 2 原样）：promptedOnce=false 时展示；
// 任一按钮（[创建]/[暂不]/[不再询问]）后置位 promptedOnce（config PUT）——
// 包括创建失败（设计 §5.1：不反复打扰）。渲染由 deps.render 交给槽位适配层
// （index.ts 注入 shell.overlay 自绘 modal）。
export type PromptAction = 'create' | 'later' | 'never'

export interface PromptResult {
  ok: boolean
  error?: string
}

export interface PromptView {
  action: PromptAction
  onDone: (result: PromptResult) => void
}

export interface PromptDeps {
  promptedOnce(): boolean
  setPromptedOnce(v: boolean): Promise<boolean>
  createShortcut(): Promise<PromptResult>
  /** 渲染回调：null = 关闭弹窗。 */
  render(view: PromptView | null): void
}

export function createPrompt(deps: PromptDeps) {
  let open = false
  function maybeShow(): void {
    if (open || deps.promptedOnce()) return
    open = true
    deps.render({
      action: 'create',
      onDone: (result) => {
        open = false
        // [暂不]/[不再询问] 与创建失败均置位（设计 §5.1）
        void deps.setPromptedOnce(true)
        // 成功才关闭；失败保留弹窗（可重试 [创建] 或改选 [暂不]/[不再询问]，
        // 后两者会以 ok:true 关闭；所有路径都已置位 promptedOnce，不会再次弹出）
        if (result.ok) deps.render(null)
      },
    })
  }
  return { maybeShow }
}
