import type {} from '@deepseek-ai/dsh-client-ui-slots'

// ui-sidebar 的 panellist 槽在当前发布物里没有单独的 .d.ts 包；按运行时
// 实际存在的 root list 槽补声明，避免为一个入口拖入整个 sidebar 包。
declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap {
    'sidebar.panellist': {
      kind: 'list'
      scope: 'root'
      owner: { size: number; active: boolean }
    }
  }
}
