// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'

// 每个测试后清空 body：残留的状态元素会污染定时刷新的 lastIndex 不重复链
// （tick 只刷新 chosen 元素后不再是产品问题，但清理让测试彼此隔离）。
afterEach(() => {
  document.body.innerHTML = ''
})
import {
  isOriginalStatus,
  patchStatusText,
  StatusPatcher,
  STATUS_SELECTOR,
} from '../src/client/patcher.js'

function makeStatus(): HTMLElement {
  const el = document.createElement('div')
  el.setAttribute('role', 'status')
  el.setAttribute('aria-live', 'polite')
  el.append(document.createTextNode('Deep diving...'))
  const clock = document.createElement('span')
  clock.className = 'clock'
  el.append(clock)
  return el
}

describe('isOriginalStatus', () => {
  it('原文文本 → true', () => {
    expect(isOriginalStatus(makeStatus())).toBe(true)
  })

  it('已替换文本 → false（不重复写）', () => {
    const el = makeStatus()
    patchStatusText(el, '摸鱼中')
    expect(isOriginalStatus(el)).toBe(false)
  })

  it('无文本子节点 → false', () => {
    const el = document.createElement('div')
    el.setAttribute('role', 'status')
    expect(isOriginalStatus(el)).toBe(false)
  })
})

describe('patchStatusText', () => {
  it('替换首个文本节点并保留时钟 span', () => {
    const el = makeStatus()
    expect(patchStatusText(el, '摸鱼中')).toBe(true)
    expect(el.firstChild?.textContent).toBe('摸鱼中')
    expect(el.lastChild?.textContent).toBe('')
  })

  it('非原文时 no-op 返回 false', () => {
    const el = makeStatus()
    patchStatusText(el, '摸鱼中')
    expect(patchStatusText(el, '划水中')).toBe(false)
    expect(el.firstChild?.textContent).toBe('摸鱼中')
  })
})

describe('StatusPatcher', () => {
  function setup() {
    const flow = document.createElement('div')
    flow.setAttribute('data-chat-flow', '')
    document.body.append(flow)
    return flow
  }

  it('start 时修补已存在的状态元素；文本被重写回原文 → characterData 观察路径用同一短语重补', async () => {
    const flow = setup()
    flow.append(makeStatus())
    const patcher = new StatusPatcher(document, () => ({
      enabled: true,
      phrases: ['摸鱼中'],
      refreshInterval: 0,
    }))
    patcher.start()
    const status = flow.querySelector(STATUS_SELECTOR)!
    expect(status.firstChild?.textContent).toBe('摸鱼中')
    // 模拟 React 把文本重写回官方原文：观察器应检测到 characterData 突变并重补同一短语
    ;(status.firstChild as Text).data = 'Deep diving...'
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(status.firstChild?.textContent).toBe('摸鱼中')
    patcher.dispose()
  })

  it('flow 内新插入状态元素 → 观察器自动修补（每轮新元素取新短语）', async () => {
    const flow = setup()
    const patcher = new StatusPatcher(document, () => ({
      enabled: true,
      phrases: ['摸鱼中', '划水中'],
      refreshInterval: 0,
    }))
    patcher.start()
    flow.append(makeStatus())
    await new Promise((resolve) => setTimeout(resolve, 20))
    const status = flow.querySelector(STATUS_SELECTOR)!
    expect(['摸鱼中', '划水中']).toContain(status.firstChild?.textContent)
    patcher.dispose()
  })

  it('整体插入含 flow 的子树 → 观察器修补', async () => {
    const patcher = new StatusPatcher(document, () => ({
      enabled: true,
      phrases: ['摸鱼中'],
      refreshInterval: 0,
    }))
    patcher.start()
    const outer = document.createElement('div')
    const flow = document.createElement('div')
    flow.setAttribute('data-chat-flow', '')
    flow.append(makeStatus())
    outer.append(flow)
    document.body.append(outer)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(flow.querySelector(STATUS_SELECTOR)!.firstChild?.textContent).toBe('摸鱼中')
    patcher.dispose()
  })

  it('enabled=false 或列表为空 → 不修补', async () => {
    const flow = setup()
    const patcher = new StatusPatcher(document, () => ({
      enabled: false,
      phrases: ['摸鱼中'],
      refreshInterval: 0,
    }))
    patcher.start()
    flow.append(makeStatus())
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(flow.querySelector(STATUS_SELECTOR)!.firstChild?.textContent).toBe('Deep diving...')
    patcher.dispose()
  })

  it('短语列表为空 → 不修补', async () => {
    const flow = setup()
    const patcher = new StatusPatcher(document, () => ({
      enabled: true,
      phrases: [],
      refreshInterval: 0,
    }))
    patcher.start()
    flow.append(makeStatus())
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(flow.querySelector(STATUS_SELECTOR)!.firstChild?.textContent).toBe('Deep diving...')
    patcher.dispose()
  })

  it('dispose 后不再修补', async () => {
    const flow = setup()
    const patcher = new StatusPatcher(document, () => ({
      enabled: true,
      phrases: ['摸鱼中'],
      refreshInterval: 0,
    }))
    patcher.start()
    patcher.dispose()
    flow.append(makeStatus())
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(flow.querySelector(STATUS_SELECTOR)!.firstChild?.textContent).toBe('Deep diving...')
  })
})
describe('StatusPatcher 定时刷新（refreshInterval > 0）', () => {
  function setup() {
    const flow = document.createElement('div')
    flow.setAttribute('data-chat-flow', '')
    document.body.append(flow)
    return flow
  }

  it('任务进行中每 interval 秒强制换新短语（不连续重复）', async () => {
    vi.useFakeTimers()
    try {
      const flow = setup()
      const patcher = new StatusPatcher(document, () => ({
        enabled: true,
        phrases: ['摸鱼中', '划水中', '烧 CPU 中'],
        refreshInterval: 30,
      }))
      patcher.start()
      flow.append(makeStatus())
      await Promise.resolve() // flush MutationObserver microtask
      const status = flow.querySelector(STATUS_SELECTOR)!
      const first = status.firstChild?.textContent
      expect(['摸鱼中', '划水中', '烧 CPU 中']).toContain(first)
      vi.advanceTimersByTime(31_000)
      const second = status.firstChild?.textContent
      expect(['摸鱼中', '划水中', '烧 CPU 中']).toContain(second)
      expect(second).not.toBe(first)
      vi.advanceTimersByTime(30_000)
      const third = status.firstChild?.textContent
      expect(third).not.toBe(second)
      patcher.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('refreshInterval=0 → 定时不刷新', async () => {
    vi.useFakeTimers()
    try {
      const flow = setup()
      const patcher = new StatusPatcher(document, () => ({
        enabled: true,
        phrases: ['摸鱼中', '划水中'],
        refreshInterval: 0,
      }))
      patcher.start()
      flow.append(makeStatus())
      await Promise.resolve()
      const status = flow.querySelector(STATUS_SELECTOR)!
      const first = status.firstChild?.textContent
      vi.advanceTimersByTime(120_000)
      expect(status.firstChild?.textContent).toBe(first)
      patcher.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('挂载补丁后间隔计时从挂载时刻起算（挂载后 29 秒不刷新，31 秒刷新）', async () => {
    vi.useFakeTimers()
    try {
      const flow = setup()
      const patcher = new StatusPatcher(document, () => ({
        enabled: true,
        phrases: ['摸鱼中', '划水中'],
        refreshInterval: 30,
      }))
      patcher.start()
      flow.append(makeStatus())
      await Promise.resolve()
      const status = flow.querySelector(STATUS_SELECTOR)!
      const first = status.firstChild?.textContent
      vi.advanceTimersByTime(29_000)
      expect(status.firstChild?.textContent).toBe(first)
      vi.advanceTimersByTime(2_000)
      expect(status.firstChild?.textContent).not.toBe(first)
      patcher.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('enabled=false → 定时不刷新', async () => {
    vi.useFakeTimers()
    try {
      const flow = setup()
      const patcher = new StatusPatcher(document, () => ({
        enabled: false,
        phrases: ['摸鱼中', '划水中'],
        refreshInterval: 30,
      }))
      patcher.start()
      flow.append(makeStatus())
      await Promise.resolve()
      const status = flow.querySelector(STATUS_SELECTOR)!
      expect(status.firstChild?.textContent).toBe('Deep diving...')
      vi.advanceTimersByTime(120_000)
      expect(status.firstChild?.textContent).toBe('Deep diving...')
      patcher.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('dispose 后定时器停止', async () => {
    vi.useFakeTimers()
    try {
      const flow = setup()
      const patcher = new StatusPatcher(document, () => ({
        enabled: true,
        phrases: ['摸鱼中', '划水中'],
        refreshInterval: 30,
      }))
      patcher.start()
      flow.append(makeStatus())
      await Promise.resolve()
      const first = flow.querySelector(STATUS_SELECTOR)!.firstChild?.textContent
      patcher.dispose()
      vi.advanceTimersByTime(120_000)
      expect(flow.querySelector(STATUS_SELECTOR)!.firstChild?.textContent).toBe(first)
    } finally {
      vi.useRealTimers()
    }
  })
})
