// @vitest-environment jsdom -- 控制器要真实 DOM 事件与滚动容器
import { afterEach, describe, expect, it } from 'vitest'
import { createSessionWindowController } from '../src/client/window-controller.js'
import { DEFAULT_SETTINGS } from '../src/client/settings.js'

/**
 * 回归钉子（2026-09-21 实测）：停在底部不动的会话曾被每 `recycleDelaySeconds` 秒 resync 一次
 * （45 秒内 2 次），因为 resync 自己那次 `scrollTop = scrollHeight` 触发的 scroll 事件把
 * "回收闸门"立刻打开了。闸门只应由用户意图（滚动/点击/按键/滚轮）清除。
 */
const mount = (): {
  el: HTMLElement
  geometry: { scrollTop: number; clientHeight: number; scrollHeight: number }
} => {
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
  return { el, geometry }
}

/** 连续等 n 个动画帧（钉底循环是逐帧跑的）。 */
const frames = async (n = 1): Promise<void> => {
  for (let i = 0; i < n; i += 1)
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)))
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
/**
 * 回归钉子（2026-09-21 用户报告）：会话收尾触发节点折叠、又恰好触发节点回收时，
 * 单帧钉底量到的是**旧高度**（resync 重渲染与折叠都在其后落地）⇒ 视口停在底部之上。
 * 修法：回收后用短窗口逐帧钉底，直到高度连续若干帧不变；用户一交互立即放弃。
 */
describe('回收后的钉底观察窗口', () => {
  it('折叠/重排在钉底之后落地也会重新钉到底部，高度稳定后收手', async () => {
    const { el, geometry } = mount()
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
    await frames(2)
    expect(el.scrollTop).toBe(3000)
    // 折叠 + resync 重渲染落地：高度变了，视口停在底部之上（旧实现的症状）
    geometry.scrollHeight = 3500
    await frames(1)
    expect(el.scrollTop).toBe(3500)
    // 高度连续稳定后收手：再变高度也不会被钉回去
    await frames(5)
    geometry.scrollHeight = 4200
    geometry.scrollTop = 100
    await frames(3)
    expect(el.scrollTop).toBe(100)
    controller.dispose()
  })

  it('用户一交互就放弃钉底（不再把视图拉回底部）', async () => {
    const { el, geometry } = mount()
    const settings = {
      ...DEFAULT_SETTINGS,
      autoLoadOlder: false,
      recycle: true,
      recycleDelaySeconds: 0,
    }
    const controller = createSessionWindowController({
      sessionId: 'session-test',
      session: () => ({
        loadOlder: () => Promise.resolve(),
        resync: () => Promise.resolve(),
        getSnapshot: () => ({ hasMore: false, running: false, loadingOlder: false }),
      }),
      root: document,
      settings: () => settings,
    })
    controller.start()
    await frames(2)
    expect(el.scrollTop).toBe(3000)
    settings.recycle = false // 隔离：只看钉底循环是否已经停手
    document.dispatchEvent(new Event('pointerdown'))
    geometry.scrollHeight = 4000
    geometry.scrollTop = 500
    await frames(4)
    expect(el.scrollTop).toBe(500)
    controller.dispose()
  })

  it('dispose 后不再钉底（不留 rAF 悬挂）', async () => {
    const { el, geometry } = mount()
    const controller = createSessionWindowController({
      sessionId: 'session-test',
      session: () => ({
        loadOlder: () => Promise.resolve(),
        resync: () => Promise.resolve(),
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
    await frames(2)
    controller.dispose()
    geometry.scrollTop = 77
    geometry.scrollHeight = 5000
    await frames(4)
    expect(el.scrollTop).toBe(77)
  })
})
