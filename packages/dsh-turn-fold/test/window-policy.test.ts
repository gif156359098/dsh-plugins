import { describe, expect, it } from 'vitest'
import {
  atBottom,
  loadThresholdPx,
  shouldLoadOlder,
  shouldRecycle,
  worthRecycling,
  type ViewportMetrics,
} from '../src/client/window-policy.js'

const view = (scrollTop: number, clientHeight = 800, scrollHeight = 8000): ViewportMetrics => ({
  scrollTop,
  clientHeight,
  scrollHeight,
})

describe('loadThresholdPx', () => {
  it('屏数 × 视口高，且不低于 200px', () => {
    expect(loadThresholdPx(800, 2)).toBe(1600)
    expect(loadThresholdPx(800, 1)).toBe(800)
    expect(loadThresholdPx(50, 1)).toBe(200)
    expect(loadThresholdPx(0, 2)).toBe(200)
  })
})

describe('shouldLoadOlder', () => {
  it('接近顶部且有更早历史 → 续页', () => {
    expect(shouldLoadOlder(view(0), { hasMore: true, loading: false }, 2)).toBe(true)
    expect(shouldLoadOlder(view(1599), { hasMore: true, loading: false }, 2)).toBe(true)
    expect(shouldLoadOlder(view(1601), { hasMore: true, loading: false }, 2)).toBe(false)
  })

  it('没有更早历史 / 正在加载 → 不续页', () => {
    expect(shouldLoadOlder(view(0), { hasMore: false, loading: false }, 2)).toBe(false)
    expect(shouldLoadOlder(view(0), { hasMore: true, loading: true }, 2)).toBe(false)
  })

  it('容器不可见/未布局（度量为 0）→ 不续页（后台会话不该被评估）', () => {
    // 实测回归：会话被切到后台时容器度量恒为 0/0/0，而 scrollTop(0) <= 阈值 恒真
    // ⇒ 45 秒内在后台连打 27 次「加载更早」，已加载行数 42 → 86
    expect(shouldLoadOlder(view(0, 0, 0), { hasMore: true, loading: false }, 2)).toBe(false)
    expect(shouldLoadOlder(view(0, 0, 5000), { hasMore: true, loading: false }, 2)).toBe(false)
  })

  it('已经贴底 → 不续页（短会话贴底时 scrollTop≈0 不能被误判成"接近顶部"）', () => {
    // 实测回归：视口 800、内容 900、滚到底（scrollTop=100）曾被判成"接近顶部"⇒ 每 5 秒续一页
    expect(shouldLoadOlder(view(100, 800, 900), { hasMore: true, loading: false }, 2)).toBe(false)
    expect(shouldLoadOlder(view(7200, 800, 8000), { hasMore: true, loading: false }, 2)).toBe(false)
  })
})

describe('atBottom / worthRecycling', () => {
  it('底部判定含松弛量', () => {
    expect(atBottom(view(7200))).toBe(true) // 7200 + 800 = 8000，正好贴底
    expect(atBottom(view(7152))).toBe(true) // 余 48，恰在松弛量内
    expect(atBottom(view(7150))).toBe(false) // 余 50 > 48
    expect(atBottom(view(7100))).toBe(false)
  })

  it('至少 3 屏才值得回收', () => {
    expect(worthRecycling(view(0, 800, 2400))).toBe(true)
    expect(worthRecycling(view(0, 800, 2399))).toBe(false)
    expect(worthRecycling(view(0, 800, 1000), 1)).toBe(true)
  })
})

describe('shouldRecycle', () => {
  const base = {
    idleMs: 91_000,
    delayMs: 90_000,
    metrics: view(7200),
    hasSelection: false,
    running: false,
  }

  it('空闲够久 + 在底部 + 有内容 → 回收', () => {
    expect(shouldRecycle(base)).toBe(true)
  })

  it('空闲不够 → 不回收', () => {
    expect(shouldRecycle({ ...base, idleMs: 89_999 })).toBe(false)
  })

  it('不在底部 / 有选区 / 正在输出 → 不回收', () => {
    expect(shouldRecycle({ ...base, metrics: view(100) })).toBe(false)
    expect(shouldRecycle({ ...base, hasSelection: true })).toBe(false)
    expect(shouldRecycle({ ...base, running: true })).toBe(false)
  })

  it('内容太少（不足 3 屏）→ 不回收', () => {
    expect(shouldRecycle({ ...base, metrics: view(0, 800, 1600) })).toBe(false)
  })
})
