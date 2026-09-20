// @vitest-environment jsdom -- 需要真实 DOM 事件与内联样式
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installDragFreeze } from '../src/client/drag-freeze.js'

type PointerEventLike = Event & { pointerId: number; button: number }

const mount = (withFlow = true): { handle: HTMLElement; flow: HTMLElement | null } => {
  document.body.innerHTML =
    '<div data-side="sidebar"></div>' + (withFlow ? '<div data-chat-flow></div>' : '')
  const handle = document.querySelector('[data-side]') as HTMLElement
  const flow = document.querySelector('[data-chat-flow]') as HTMLElement | null
  if (flow !== null) {
    // jsdom 没有布局引擎：桩一个稳定的宽度
    flow.getBoundingClientRect = () =>
      ({ width: 640, height: 100, top: 0, left: 0, right: 640, bottom: 100, x: 0, y: 0 }) as DOMRect
  }
  return { handle, flow }
}

const fire = (type: string, target: EventTarget, pointerId = 7): void => {
  const event = new Event(type, { bubbles: true }) as PointerEventLike
  event.pointerId = pointerId
  event.button = 0
  target.dispatchEvent(event)
}

const installed: { dispose(): void }[] = []
const install = (options: Parameters<typeof installDragFreeze>[1]) => {
  const handle = installDragFreeze(document, options)
  installed.push(handle)
  return handle
}
afterEach(() => {
  // 统一回收，避免某个用例断言失败后实例泄漏污染后续用例
  while (installed.length > 0) installed.pop()?.dispose()
  document.body.innerHTML = ''
  vi.useRealTimers()
})

describe('installDragFreeze', () => {
  it('拖拽期间冻结正文宽度并加 containment，松手后还原', () => {
    const { handle, flow } = mount()
    const freeze = install({ enabled: () => true })
    fire('pointerdown', handle)
    expect(freeze.active()).toBe(true)
    expect(flow?.style.width).toBe('640px')
    expect(flow?.style.contain).toBe('layout paint style')
    // 只写 width 会被 flex 布局忽略（第一版实测"看起来冻结了、正文照样重排"）⇒ 必须同时钉住 flex
    expect(flow?.style.flexGrow).toBe('0')
    expect(flow?.style.flexShrink).toBe('0')
    expect(flow?.style.flexBasis).toBe('640px')
    expect(flow?.style.minWidth).toBe('640px')
    expect(flow?.style.maxWidth).toBe('640px')
    fire('pointerup', handle)
    expect(freeze.active()).toBe(false)
    expect(flow?.style.width).toBe('')
    expect(flow?.style.contain).toBe('')
    expect(flow?.style.flexBasis).toBe('')
    expect(flow?.style.flexGrow).toBe('')
    expect(flow?.style.flexShrink).toBe('')
    expect(flow?.style.minWidth).toBe('')
    expect(flow?.style.maxWidth).toBe('')
    freeze.dispose()
  })

  it('开关关闭时不冻结', () => {
    const { handle, flow } = mount()
    const freeze = install({ enabled: () => false })
    fire('pointerdown', handle)
    expect(freeze.active()).toBe(false)
    expect(flow?.style.width).toBe('')
    freeze.dispose()
  })

  it('非手柄元素上的按下不触发冻结', () => {
    const { flow } = mount()
    const freeze = install({ enabled: () => true })
    fire('pointerdown', document.body)
    expect(freeze.active()).toBe(false)
    expect(flow?.style.width).toBe('')
    freeze.dispose()
  })

  it('空白会话（无正文容器）不进入冻结态、不写内联样式', () => {
    const { handle } = mount(false)
    const freeze = install({ enabled: () => true })
    fire('pointerdown', handle)
    expect(freeze.active()).toBe(false)
  })

  it('其它指针 id 的抬起不会误结束冻结', () => {
    const { handle } = mount()
    const freeze = install({ enabled: () => true })
    fire('pointerdown', handle, 7)
    fire('pointerup', handle, 9)
    expect(freeze.active()).toBe(true)
    fire('pointerup', handle, 7)
    expect(freeze.active()).toBe(false)
    freeze.dispose()
  })

  it('超时兜底会强制还原（防止拖拽中断后一直冻结）', () => {
    vi.useFakeTimers()
    const { handle, flow } = mount()
    const freeze = install({ enabled: () => true, maxHoldMs: 5_000 })
    fire('pointerdown', handle)
    expect(flow?.style.width).toBe('640px')
    vi.advanceTimersByTime(5_000)
    expect(freeze.active()).toBe(false)
    expect(flow?.style.width).toBe('')
    freeze.dispose()
  })

  it('手柄判定有 cursor: col-resize 兜底（官方换手柄结构时不至于失效）', () => {
    const { handle, flow } = mount()
    handle.setAttribute('role', 'separator')
    const freeze = install({ enabled: () => true })
    const view = document.defaultView as unknown as {
      getComputedStyle: (el: Element) => CSSStyleDeclaration
    }
    const original = view.getComputedStyle
    view.getComputedStyle = ((el: Element) =>
      el === handle
        ? ({ cursor: 'col-resize' } as unknown as CSSStyleDeclaration)
        : original.call(window, el)) as typeof view.getComputedStyle
    try {
      handle.removeAttribute('role')
      fire('pointerdown', handle)
      expect(freeze.active()).toBe(true)
      expect(flow?.style.width).toBe('640px')
    } finally {
      view.getComputedStyle = original
    }
  })

  it('dispose 会还原样式并停止响应', () => {
    const { handle, flow } = mount()
    const freeze = installDragFreeze(document, { enabled: () => true })
    fire('pointerdown', handle)
    freeze.dispose()
    expect(flow?.style.width).toBe('')
    fire('pointerdown', handle)
    expect(freeze.active()).toBe(false)
  })
})
