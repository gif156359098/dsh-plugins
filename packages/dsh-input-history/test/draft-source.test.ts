// 2026-09-20 回归钉子：草稿读取来源与空白归一。
//
// 事故：插件用编辑面 innerText 当草稿，视觉为空的 Lexical 编辑面返回 "\n"
// （官方草稿是 ""）→ ① 在最新条目按 ↓ 落到「越过最新」哨兵位（徽标 0/n 却仍显示
// 最新条目，要再按一次才回空）；② 把 "\n" 写回编辑面，每轮多一个空段，输入框
// 越按越高（实测 blocks 1 → 2 → 5、高度 36 → 52 → 124）。
import { describe, expect, it } from 'vitest'
import { navReset, navStep } from '../src/client/history'
import { normalizeDraft, readDraft, shouldWriteDraft } from '../src/client/draft-source'

describe('草稿归一 normalizeDraft', () => {
  it('空串与纯空白（innerText 的空输入框）都归一成空草稿', () => {
    expect(normalizeDraft('')).toBe('')
    expect(normalizeDraft('\n')).toBe('')
    expect(normalizeDraft('\n\n\n\n')).toBe('')
    expect(normalizeDraft(' \t\n ')).toBe('')
  })

  it('有内容的草稿原样保留（含首尾空白与内部换行）', () => {
    expect(normalizeDraft('abc')).toBe('abc')
    expect(normalizeDraft(' a\n b ')).toBe(' a\n b ')
    expect(normalizeDraft('\nabc\n')).toBe('\nabc\n')
  })
})

describe('草稿读取 readDraft', () => {
  const store = (draft: unknown) => ({ state: { getSnapshot: () => ({ draft }) } })

  it('优先官方输入状态：DOM 报 "\n" 时也必须读出空草稿（本事故的核心）', () => {
    expect(readDraft(store(''), () => '\n')).toBe('')
    // 反向：DOM 里有内容、官方 store 为空 → 以官方为准
    expect(readDraft(store(''), () => 'recalled')).toBe('')
  })

  it('官方值有内容时原样返回', () => {
    expect(readDraft(store('hello'), () => '\n')).toBe('hello')
  })

  it('官方 store 缺席/抛错/非字符串 → 退回 DOM 读取（并归一）', () => {
    expect(readDraft(undefined, () => 'dom')).toBe('dom')
    expect(readDraft({}, () => 'dom')).toBe('dom')
    expect(
      readDraft(
        {
          state: {
            getSnapshot: () => {
              throw new Error('not ready')
            },
          },
        },
        () => 'dom',
      ),
    ).toBe('dom')
    expect(readDraft(store(42), () => 'dom')).toBe('dom')
    // DOM 兜底本身是空输入框的 "\n" → 空草稿
    expect(readDraft(undefined, () => '\n')).toBe('')
  })

  it('兜底读取也抛错时按空草稿处理（绝不把异常抛给按键路径）', () => {
    expect(
      readDraft(undefined, () => {
        throw new Error('boom')
      }),
    ).toBe('')
  })
})

describe('写回判定 shouldWriteDraft', () => {
  it('目标与现状都为空 → 不写（避免"把空写进空"多出空段）', () => {
    expect(shouldWriteDraft('', '')).toBe(false)
  })

  it('要清空已有内容 / 要写入历史条目 → 必须写', () => {
    expect(shouldWriteDraft('', 'recalled')).toBe(true)
    expect(shouldWriteDraft('recalled', '')).toBe(true)
    expect(shouldWriteDraft('a', 'b')).toBe(true)
  })
})

describe('端到端语义：↑ 后必须一次 ↓ 回到空草稿（用户报告的序列）', () => {
  const entries = ['E1', 'E2']

  it('归一后的空草稿：↑ 落在最新条目，一次 ↓ 回空并退出激活', () => {
    const up = navStep(navReset(), 'up', normalizeDraft('\n'), entries)
    expect(up.draft).toBe('E2')
    expect(up.state.cursor).toBe(1)

    const down = navStep(up.state, 'down', normalizeDraft('E2'), entries)
    expect(down.draft).toBe('')
    expect(down.state.cursor).toBeNull()
  })

  it('反例：未归一的 "\n" 会被当成 liveDraft → 走「越过最新」哨兵位（事故形态）', () => {
    const up = navStep(navReset(), 'up', '\n', entries)
    const down = navStep(up.state, 'down', 'E2', entries)
    // 仍然显示最新条目（用户看到的 0/n），必须再按一次 ↓
    expect(down.draft).toBe('E2')
    expect(down.state.cursor).toBe(entries.length)
    const again = navStep(down.state, 'down', 'E2', entries)
    expect(again.draft).toBe('\n') // 写回的就是这串空白 → 空行累积
  })
})
