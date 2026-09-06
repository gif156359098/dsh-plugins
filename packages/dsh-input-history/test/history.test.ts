import { describe, expect, it } from 'vitest'
import {
  buildHistoryEntries,
  caretAtFirstLine,
  caretAtLastLine,
  deriveEntries,
  deriveOutlineEntries,
  deriveProjectionEntries,
  leadingGrowth,
  mergeOutlineWithWindow,
  navInterrupt,
  navReset,
  navStep,
  type HistoryNodeLike,
  type NavState,
  type OutlineStateLike,
  type OutlineEntryLike,
  type ProjectionEntryLike,
} from '../src/client/history.js'

const n = (kind: string, ...texts: (string | null)[]): HistoryNodeLike => ({
  kind,
  content: texts.map((text) => (text === null ? { type: 'image' } : { type: 'text', text })),
})
const IDLE: NavState = { entries: [], cursor: null, liveDraft: '' }

describe('deriveEntries', () => {
  it('joins text blocks of user nodes with newlines, oldest first', () => {
    const nodes = [n('user', 'a'), n('user', 'b', 'c')]
    expect(deriveEntries(nodes)).toEqual(['a', 'b\nc'])
  })
  it('skips image-only and empty messages', () => {
    const nodes = [n('user', null), n('user', ''), n('user', '  '), n('user', 'x')]
    expect(deriveEntries(nodes)).toEqual(['x'])
  })
  it('skips consecutive duplicates but keeps non-adjacent repeats', () => {
    const nodes = [n('user', 'hi'), n('user', 'hi'), n('user', 'yo'), n('user', 'hi')]
    expect(deriveEntries(nodes)).toEqual(['hi', 'yo', 'hi'])
  })
  it('includes steering nodes and ignores other kinds', () => {
    const nodes = [
      n('context', 'ctx'),
      n('steering', 'steer'),
      n('user', 'usr'),
      n('assistant', 'asst'),
    ]
    expect(deriveEntries(nodes)).toEqual(['steer', 'usr'])
  })
})

describe('deriveOutlineEntries', () => {
  const entry = (
    turn: number,
    prompt: string,
    response = '',
  ): OutlineStateLike['turns'][number] => ({
    turn,
    seq: turn,
    prompt,
    response,
  })
  it('按 turn 顺序提取非空 prompt，旧→新', () => {
    const outline: OutlineStateLike = {
      turns: [entry(1, '第一条'), entry(2, '第二条'), entry(3, '第三条')],
    }
    expect(deriveOutlineEntries(outline)).toEqual(['第一条', '第二条', '第三条'])
  })
  it('空 prompt（无输入锚点）跳过', () => {
    const outline: OutlineStateLike = {
      turns: [entry(1, ''), entry(2, '  '), entry(3, '有效')],
    }
    expect(deriveOutlineEntries(outline)).toEqual(['有效'])
  })
  it('连续重复去重（同文案再次输入仅保留一次）', () => {
    const outline: OutlineStateLike = {
      turns: [entry(1, 'hi'), entry(2, 'hi'), entry(3, 'yo'), entry(4, 'hi')],
    }
    expect(deriveOutlineEntries(outline)).toEqual(['hi', 'yo', 'hi'])
  })
  it('undefined 或空 turns → 空数组', () => {
    expect(deriveOutlineEntries(undefined)).toEqual([])
    expect(deriveOutlineEntries({ turns: [] })).toEqual([])
  })
})

describe('mergeOutlineWithWindow', () => {
  it('窗口内匹配（outline 是完整文本前缀）→ 用完整版替换', () => {
    const merged = mergeOutlineWithWindow(
      ['早期输入', '短预览…'],
      ['早期输入完整版很长', '短预览完整版'],
    )
    // '早期输入' 是 '早期输入完整版很长' 的前缀 → 替换；'短预览…' 不是
    // '短预览完整版' 的前缀（内容不同）→ 保留预览
    expect(merged).toEqual(['早期输入完整版很长', '短预览…'])
  })
  it('窗口外条目保留预览（不替换）', () => {
    const merged = mergeOutlineWithWindow(['第一条'], [])
    expect(merged).toEqual(['第一条'])
  })
  it('窗口条目按前缀依次匹配（每个窗口条目只使用一次）', () => {
    // 两个 outline 相同 'a'，窗口有 'a完整' 与 'a细节'：首个 'a' 匹配 'a完整'，
    // 第二个 'a' 匹配 'a细节'（都用上）；'b' 无窗口条目 → 保留预览
    const merged = mergeOutlineWithWindow(['a', 'a', 'b'], ['a完整', 'a细节'])
    expect(merged).toEqual(['a完整', 'a细节', 'b'])
  })
  it('outline 空 → 空数组', () => {
    expect(mergeOutlineWithWindow([], ['x'])).toEqual([])
  })
})

describe('leadingGrowth', () => {
  it('头部扩展 n 条 → 返回 n', () => {
    expect(leadingGrowth(['z', 'a', 'b'], ['a', 'b'])).toBe(1)
    expect(leadingGrowth(['z', 'y', 'a', 'b'], ['a', 'b'])).toBe(2)
  })
  it('同项前 preview→完整文本（前缀）仍视为一致', () => {
    expect(leadingGrowth(['z', '短预览', 'b'], ['短预览完整版...', 'b'])).toBe(1)
  })
  it('内容变化（非头部扩展）→ 0', () => {
    expect(leadingGrowth(['a', 'x'], ['a', 'b'])).toBe(0)
  })
  it('fresh 短于 base → 0', () => {
    expect(leadingGrowth(['a'], ['a', 'b', 'c'])).toBe(0)
  })
})

describe('caretAtFirstLine', () => {
  it('true for single-line drafts at any caret', () => {
    expect(caretAtFirstLine('hello', 0)).toBe(true)
    expect(caretAtFirstLine('hello', 5)).toBe(true)
  })
  it('true only before the first newline', () => {
    expect(caretAtFirstLine('a\nb', 0)).toBe(true)
    expect(caretAtFirstLine('a\nb', 1)).toBe(true)
    expect(caretAtFirstLine('a\nb', 2)).toBe(false)
    expect(caretAtFirstLine('a\nb', 3)).toBe(false)
  })
  it('true for empty draft', () => {
    expect(caretAtFirstLine('', 0)).toBe(true)
  })
})

describe('caretAtLastLine', () => {
  it('true for single-line drafts at any caret', () => {
    expect(caretAtLastLine('hello', 0)).toBe(true)
  })
  it('true only after the last newline', () => {
    expect(caretAtLastLine('a\nb', 0)).toBe(false)
    expect(caretAtLastLine('a\nb', 1)).toBe(false)
    expect(caretAtLastLine('a\nb', 2)).toBe(true)
    expect(caretAtLastLine('a\nb', 3)).toBe(true)
  })
  it('true for empty draft', () => {
    expect(caretAtLastLine('', 0)).toBe(true)
  })
})

describe('navStep', () => {
  const entries = ['first', 'second', 'third']

  it('up on idle activates at the newest entry, saving liveDraft', () => {
    const r = navStep(IDLE, 'up', 'typing', entries)
    expect(r.draft).toBe('third')
    expect(r.state).toEqual({ entries, cursor: 2, liveDraft: 'typing' })
  })
  it('up on idle with no entries returns null draft (pass through)', () => {
    const r = navStep(IDLE, 'up', '', [])
    expect(r.draft).toBeNull()
    expect(r.state).toEqual(IDLE)
  })
  it('up moves backward; stays at the oldest entry', () => {
    const a = navStep(IDLE, 'up', '', entries)
    const b = navStep(a.state, 'up', a.draft!, entries)
    expect(b.draft).toBe('second')
    const c = navStep(b.state, 'up', b.draft!, entries)
    expect(c.draft).toBe('first')
    const d = navStep(c.state, 'up', c.draft!, entries)
    expect(d.draft).toBeNull() // 已在最旧，不动
    expect(d.state).toEqual(c.state)
  })
  it('down moves forward; past newest restores liveDraft and deactivates', () => {
    const a = navStep(IDLE, 'up', 'typing', entries)
    const b = navStep(a.state, 'down', a.draft!, entries)
    expect(b.draft).toBe('third')
    const c = navStep(b.state, 'down', b.draft!, entries)
    expect(c.draft).toBe('typing')
    expect(c.state).toEqual(IDLE)
  })
  it('down on idle returns null draft (pass through)', () => {
    const r = navStep(IDLE, 'down', '', entries)
    expect(r.draft).toBeNull()
  })
  it('restores the live draft as-is when it was empty', () => {
    const a = navStep(IDLE, 'up', '', entries)
    const c = navStep(a.state, 'down', a.draft!, entries)
    expect(c.draft).toBe('')
    expect(c.state).toEqual(IDLE)
  })
  it('resets when entries changed since activation (a send happened)', () => {
    const a = navStep(IDLE, 'up', 'typing', entries)
    // 发送后新消息在列表末尾（=最新），旧列表整体前移
    const fresh = [...entries, 'zero']
    const r = navStep(a.state, 'down', a.draft!, fresh)
    expect(r.state).toEqual(IDLE) // 旧 entries 弃用 → 按新 entries 从未激活处理
    expect(r.draft).toBeNull() // down 未激活 → 放行
    const r2 = navStep(a.state, 'up', a.draft!, fresh)
    expect(r2.draft).toBe('zero') // up 未激活 → 按新列表激活
    expect(r2.state.liveDraft).toBe(a.draft!)
  })
  it('restarts from the newest when the draft was cleared under an active nav (send)', () => {
    // 发送清空草稿是程序化 setDraft，不触发 input 事件 → navInterrupt 未执行，
    // 且发送文本与最新一条相同（deriveEntries 连续去重）→ entries 内容不变。
    // 按 ↑ 必须重新从最新一条激活，而不是在旧位置上继续步进（原 bug：切到第二条）。
    const a = navStep(IDLE, 'up', '', entries)
    expect(a.draft).toBe('third')
    const r = navStep(a.state, 'up', '', entries) // 草稿已被清空，freshEntries 不变
    expect(r.draft).toBe('third')
    expect(r.state.cursor).toBe(2)
    expect(r.state.liveDraft).toBe('')
  })
  it('keeps liveDraft empty when the draft was cleared under an active nav', () => {
    const a = navStep(IDLE, 'up', 'typing', entries)
    const r = navStep(a.state, 'up', '', entries) // 发送清空后按 ↑
    expect(r.draft).toBe('third')
    expect(r.state.liveDraft).toBe('')
  })
  it('does not treat the past-newest sentinel as a desynced draft', () => {
    // liveDraft 非空时 ↓ 越过最新 → sentinel（cursor === entries.length），
    // 草稿仍显示最新条目文本，不得触发脱节中断。
    const a = navStep(IDLE, 'up', 'typing', entries)
    const b = navStep(a.state, 'down', a.draft!, entries)
    expect(b.state.cursor).toBe(entries.length) // sentinel
    expect(b.draft).toBe('third')
    const c = navStep(b.state, 'down', b.draft!, entries)
    expect(c.draft).toBe('typing')
    expect(c.state).toEqual(IDLE)
  })
  it('头部扩展（投影 seed 补早）→ 导航不重置，cursor 正确偏移', () => {
    // 激活后投影渐进 seed 补入更早 turn：fresh 头部新增条目，旧条目在尾部。
    // 导航必须保持激活（不允许 reset 回最新），cursor 随头部增量移动。
    const a = navStep(IDLE, 'up', 'typing', entries) // cursor=2 ('third')
    const fresh = ['zero0', 'first', 'second', 'third'] // 头部 +1
    const b = navStep(a.state, 'up', a.draft!, fresh)
    expect(b.draft).toBe('second') // 正常上移，而非 reset 到 fresh 末尾
    expect(b.state.cursor).toBe(2) // fresh[2] = 'second'
    expect(b.state.entries).toEqual(fresh)
  })
  it('头部多条目扩展 → cursor 偏移 2', () => {
    const a = navStep(IDLE, 'up', 'typing', entries)
    const fresh = ['z0', 'z1', 'first', 'second', 'third'] // 头部 +2
    const b = navStep(a.state, 'up', a.draft!, fresh)
    expect(b.draft).toBe('second')
    expect(b.state.cursor).toBe(3) // fresh[3] = 'second'
    expect(b.state.entries).toEqual(fresh)
  })
  it('尾部扩展（发送新消息）→ 仍按会话变更重置（旧行为保留）', () => {
    const a = navStep(IDLE, 'up', 'typing', entries)
    const fresh = [...entries, 'zero'] // 新消息在末尾（最新）
    const r = navStep(a.state, 'up', a.draft!, fresh)
    // 非头部扩展（leadingGrowth=0）→ changed → 重置后按新列表激活（最末）
    expect(r.draft).toBe('zero')
    expect(r.state.cursor).toBe(fresh.length - 1)
  })
})

describe('navInterrupt / navReset', () => {
  it('interrupt deactivates while keeping entries', () => {
    const a = navStep(IDLE, 'up', 'typing', ['x', 'y'])
    const s = navInterrupt(a.state)
    expect(s.cursor).toBeNull()
    expect(s.liveDraft).toBe('')
    expect(s.entries).toEqual(['x', 'y'])
  })
  it('reset returns a fresh idle state', () => {
    expect(navReset()).toEqual(IDLE)
  })
})

// ── dsh 0.1.2-rc.1：turnOutline 投影主数据面（全量、不受窗口裁切）──
// 官方 rc.1 起 tail page 的 projections 块冷开即 seed turnOutline（host 全量 fold），
// 与右侧 timeline 同源；键盘历史改经 buildHistoryEntries 合并：
//   窗口内 turn → legacy.nodes 完整文本；窗口外 turn → turnOutline 预览。
describe('buildHistoryEntries (turnOutline 主数据面)', () => {
  const o = (turn: number, seq: number, prompt: string): OutlineEntryLike => ({
    turn,
    seq: seq as never, // SessionSeq 品牌由调用方处理；纯函数只读数值
    prompt,
    response: '',
  })
  const ns = (kind: string, seq: number, ...texts: string[]): HistoryNodeLike => ({
    kind,
    ...(Number.isFinite(seq) ? { seq } : {}),
    content: texts.map((text) => ({ type: 'text', text })),
  })

  it('窗口外 turn 保留预览，窗口内 turn 用完整文本（顺序按 turn 递增）', () => {
    const outline = [o(1, 10, '早期输入预览'), o(2, 20, '窗口内输入'), o(3, 30, '最新输入')]
    const nodes = [ns('user', 21, '窗口内输入完整版'), ns('user', 31, '最新输入完整版')]
    expect(buildHistoryEntries(outline, nodes)).toEqual([
      '早期输入预览', // 窗口外：turn1 无窗口节点 → 预览
      '窗口内输入完整版',
      '最新输入完整版',
    ])
  })
  it('窗口内 turn 多节点（user + steering）全部收录，按 seq 顺序', () => {
    const outline = [o(1, 10, 'prompt 预览')]
    const nodes = [ns('steering', 12, 'steer'), ns('user', 11, 'prompt 完整版')]
    expect(buildHistoryEntries(outline, nodes)).toEqual(['prompt 完整版', 'steer'])
  })
  it('窗口节点 seq 早于 outline 首个 turn（会话起始窗口段）→ 归入首个 turn 完整文本', () => {
    const outline = [o(5, 50, 'turn5 预览'), o(6, 60, 'turn6 预览')]
    // 窗口起点位于列表最前（seq < 第一个 turn/start）：该节点按首个 turn 收录
    const nodes = [
      ns('user', 48, '早期完整'),
      ns('user', 52, 'turn5 完整'),
      ns('user', 61, 'turn6 完整'),
    ]
    expect(buildHistoryEntries(outline, nodes)).toEqual(['早期完整', 'turn5 完整', 'turn6 完整'])
  })
  it('窗口节点落在 turn 区间（冷开窗口起始于可见 turn 中段）→ 该 turn 用完整文本', () => {
    const outline = [o(5, 50, 'turn5 预览'), o(6, 60, 'turn6 预览')]
    const nodes = [ns('user', 52, 'turn5 完整'), ns('user', 61, 'turn6 完整')]
    expect(buildHistoryEntries(outline, nodes)).toEqual(['turn5 完整', 'turn6 完整'])
  })
  it('outline undefined / 空 → 退化为窗口条目（向后兼容）', () => {
    const nodes = [ns('user', 1, 'a'), ns('user', 2, 'b')]
    expect(buildHistoryEntries(undefined, nodes)).toEqual(['a', 'b'])
    expect(buildHistoryEntries([], nodes)).toEqual(['a', 'b'])
  })
  it('空 prompt 跳过（如纯图片 turn）；连续重复去重', () => {
    const outline = [o(1, 10, ''), o(2, 20, 'hi'), o(3, 30, 'hi')]
    expect(buildHistoryEntries(outline, [])).toEqual(['hi'])
  })
  it('窗口节点完全覆盖时输出窗口完整文本（不倒灌预览）', () => {
    const outline = [o(1, 10, 'a 预览'), o(2, 20, 'b 预览'), o(3, 30, 'c 预览')]
    const nodes = [ns('user', 11, 'a 完整'), ns('user', 21, 'b 完整'), ns('user', 31, 'c 完整')]
    expect(buildHistoryEntries(outline, nodes)).toEqual(['a 完整', 'b 完整', 'c 完整'])
  })
})

describe('navStep 内容演进（预览→完整文本 不进位重置）', () => {
  const entries = ['预览一', '预览二', '预览三']
  it('同长度且逐项同源（完整文本以预览开头）时保持 cursor', () => {
    const a = navStep(IDLE, 'up', 'typing', entries) // cursor=2 ('预览三')
    const fresh = ['预览一完整', '预览二完整', '预览三完整']
    const b = navStep(a.state, 'up', a.draft!, fresh)
    // 内容演进不算会话变更：cursor 保持 2 → 上移一格到 1
    expect(b.draft).toBe('预览二完整')
    expect(b.state.cursor).toBe(1)
    expect(b.state.entries).toEqual(fresh)
  })
  it('长度变化（会话发送）仍按会话变更重置', () => {
    const a = navStep(IDLE, 'up', 'typing', entries)
    const fresh = ['预览一完整', '预览二完整', '预览三完整', '新消息']
    const r = navStep(a.state, 'up', a.draft!, fresh)
    expect(r.state.cursor).toBe(fresh.length - 1) // 重置后从未激活按最新激活
    expect(r.draft).toBe('新消息')
  })
})

// ── 投影主数据面派生（dshInputHistory wire = 条目数组，旧→新）──
describe('deriveProjectionEntries', () => {
  const e = (seq: number, text: string): ProjectionEntryLike => ({
    seq,
    time: seq,
    turn: 1,
    kind: 'user',
    text,
  })

  it('保序输出条目文本，旧→新', () => {
    expect(deriveProjectionEntries([e(1, '第一条'), e(2, '第二条')])).toEqual(['第一条', '第二条'])
  })

  it('空文本/纯空白条目跳过', () => {
    expect(deriveProjectionEntries([e(1, ''), e(2, '   '), e(3, '有效')])).toEqual(['有效'])
  })

  it('连续重复去重（非相邻重复保留）', () => {
    expect(deriveProjectionEntries([e(1, 'hi'), e(2, 'hi'), e(3, 'yo'), e(4, 'hi')])).toEqual([
      'hi',
      'yo',
      'hi',
    ])
  })

  it('undefined（投影缺席）→ 空数组', () => {
    expect(deriveProjectionEntries(undefined)).toEqual([])
  })

  it('多行文本原样保留（host 完整文本不截断）', () => {
    expect(deriveProjectionEntries([e(1, '第一行\n代码')])).toEqual(['第一行\n代码'])
  })
})
