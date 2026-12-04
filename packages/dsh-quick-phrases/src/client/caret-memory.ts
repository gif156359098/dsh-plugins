/**
 * composer caret 记忆：面板抢走焦点后，靠它把 caret 原样交还。
 *
 * 为什么不能只调 SessionInput.focus()：
 * - 官方 focus() 的实现是 `rootElement.focus({preventScroll:true}); editor.focus()`；
 * - 第一步的 rootElement.focus() 会让浏览器把 DOM 光标放到可编辑区开头，随之而来的
 *   selectionchange 被 Lexical 采纳成 offset 0（覆盖掉它内部记的选区）；
 * - 于是第二部 editor.focus() 只会把 0 再 clone 一遍——用户看到「光标跳回开头」。
 *
 * 做法：常驻监听 document 的 selectionchange，只要选区落在 composer 里就把 DOM Range
 * 连同当时的纯文本记下来（焦点离开 composer 后这份记忆仍然有效，这正是我们要的
 * 「上次的光标位置」）。交还焦点时先把 Range 塞回去，再调官方 focus()：
 * rootElement.focus() 看到 DOM 里已有正确光标就不会挪动它，Lexical 也不会把它改写成 0。
 * 顺序不能颠倒：先 focus 再塞 Range 会被 Lexical 的 selectionchange 覆盖成 0（实测）。
 *
 * 草稿变过（面板插入了短语）就不恢复旧 Range：那时旧偏移已失效，官方 insertText
 * 已经把新位置写进 Lexical 选区，让它自己决定。
 */

/** composer 的可编辑根节点（与官方 SessionInputShell 的锚点一致）。 */
function composerEditable(): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    '[data-composer-seat] [contenteditable="true"], [data-composer-seat] textarea',
  )
}

function composerText(node: HTMLElement): string {
  if (node instanceof HTMLTextAreaElement) return node.value
  return node.innerText ?? node.textContent ?? ''
}

export interface ComposerCaretMemory {
  /** 开始跟踪 composer 光标；返回注销函数。 */
  attach(): () => void
  /** 面板打开、焦点即将被搜索框抢走时再抓一次（常驻监听之外的保险）。 */
  remember(): void
  /** 交还焦点前调用：把记下的选区放回去。返回是否真的放回去了。 */
  restore(): boolean
}

export function createComposerCaretMemory(): ComposerCaretMemory {
  let saved: { range: Range; text: string } | null = null

  const capture = (): void => {
    const node = composerEditable()
    const selection = window.getSelection()
    if (node === null || selection === null || selection.rangeCount === 0) return
    const range = selection.getRangeAt(0)
    // 只在 caret 确实落在 composer 里时才记：焦点在正文/输入框之外时没有
    // 「原来的位置」可还，强行塞一个 Range 反而会把 caret 拖到奇怪的位置。
    if (!node.contains(range.startContainer)) return
    saved = { range: range.cloneRange(), text: composerText(node) }
  }

  return {
    attach() {
      const onSelectionChange = (): void => capture()
      document.addEventListener('selectionchange', onSelectionChange)
      return () => document.removeEventListener('selectionchange', onSelectionChange)
    },

    remember: capture,

    restore() {
      const remembered = saved
      if (remembered === null) return false
      const node = composerEditable()
      // 节点被重渲染掉（Range 失效）或草稿变过（偏移已失效）：交给官方 focus() 兜底。
      if (node === null || !node.contains(remembered.range.startContainer)) return false
      if (composerText(node) !== remembered.text) return false
      const selection = window.getSelection()
      if (selection === null) return false
      selection.removeAllRanges()
      selection.addRange(remembered.range)
      return true
    },
  }
}
