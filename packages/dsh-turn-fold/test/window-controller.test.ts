// @vitest-environment jsdom -- 控制器要真实 DOM 事件与滚动容器
import { afterEach, describe, expect, it } from 'vitest'
import { createSessionWindowController } from '../src/client/window-controller.js'
import { DEFAULT_SETTINGS } from '../src/client/settings.js'

/**
 * 回归钉子（2026-09-21 实测）：停在底部不动的会话曾被每 `recycleDelaySeconds` 秒 resync 一次
 * （45 秒内 2 次），因为 resync 自己那次 `scrollTop = scrollHeight` 触发的 scroll 事件把
 * "回收闸门"立刻打开了。闸门只应由用户意图（滚动/点击/按键/滚轮）清除。
 */
const mount = (): { el: HTMLElement } => {
  document.body.innerHTML = '<div data-conversation-scroll></div>'
  const el = document.querySelector('[data-conversation-scroll]') as HTMLElement
  const geometry = { scrollTop: 2200, clientHeight: 800, scrollHeight: 3000 }
  for (const key of ['scrollTop', 'clientHeight', 'scrollHeight'] as const) {
    Object.defineProperty(el, key, {
      configurable: true,
      get: () => geometry[key],
      set: (value: number) => {
        geometry[key] = value
      },
    })
  }
  return { el }
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('createSessionWindowController 的回收闸门', () => {
  it('回收一次后不再自动回收，直到用户产生意图（scroll 不算）', () => {
    const { el } = mount()
    let resyncs = 0
    const controller = createSessionWindowController({
      sessionId: 'session-test',
      session: () => ({
        loadOlder: () => Promise.resolve(),
        resync: () => {
          resyncs += 1
          return Promise.resolve()
        },
        getSnapshot: () => ({ hasMore: false, running: false, loadingOlder: false }),
      }),
      root: document,
      settings: () => ({
        ...DEFAULT_SETTINGS,
        autoLoadOlder: false,
        recycle: true,
        recycleDelaySeconds: 0,
      }),
    })
    controller.start()
    expect(resyncs).toBe(1)
    // 程序自身的 scroll（resync 后把视口钉回底部）不得打开闸门
    el.dispatchEvent(new Event('scroll'))
    controller.evaluate()
    expect(resyncs).toBe(1)
    // 用户意图（点击）后允许再次回收
    document.dispatchEvent(new Event('pointerdown'))
    controller.evaluate()
    expect(resyncs).toBe(2)
    controller.dispose()
  })

  it('未贴底 / 会话在跑 → 不回收', () => {
    const { el } = mount()
    const geometry = { scrollTop: 0, clientHeight: 800, scrollHeight: 3000 }
    for (const key of ['scrollTop', 'clientHeight', 'scrollHeight'] as const) {
      Object.defineProperty(el, key, {
        configurable: true,
        get: () => geometry[key],
        set: (v: number) => {
          geometry[key] = v
        },
      })
    }
    let resyncs = 0
    const controller = createSessionWindowController({
      sessionId: 'session-test',
      session: () => ({
        loadOlder: () => Promise.resolve(),
        resync: () => {
          resyncs += 1
          return Promise.resolve()
        },
        getSnapshot: () => ({ hasMore: false, running: false, loadingOlder: false }),
      }),
      root: document,
      settings: () => ({
        ...DEFAULT_SETTINGS,
        autoLoadOlder: false,
        recycle: true,
        recycleDelaySeconds: 0,
      }),
    })
    controller.evaluate()
    expect(resyncs).toBe(0)
    controller.dispose()
  })
})
