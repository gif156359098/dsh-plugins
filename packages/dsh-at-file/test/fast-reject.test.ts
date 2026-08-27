// test/fast-reject.test.ts
import { describe, expect, it } from 'vitest'
import {
  FAST_REJECT_PRESET,
  normalizeFastReject,
  rejectInvalidChar,
  rejectProse,
  shouldFastReject,
} from '../src/client/fast-reject.js'

const RULE = FAST_REJECT_PRESET.cjkProse

describe('rejectProse', () => {
  it('rejects long CJK prose without dot or slash', () => {
    expect(rejectProse('最新版本更新了哪些内容啊这次', RULE)).toBe(true) // 14 CJK chars, no dot/slash
  })
  it('slashExempt: slash-containing CJK prose passes (goes to index layer)', () => {
    expect(rejectProse('opencode-ai/cli最新版本更新了哪些内容', RULE)).toBe(false) // contains /
  })
  it('passes queries below minLength', () => {
    expect(rejectProse('需求', RULE)).toBe(false) // 2 chars
    expect(rejectProse('需求文档草稿说明', RULE)).toBe(false) // 8 chars < 12
  })
  it('passes exactly at minLength-1 and rejects at minLength', () => {
    const eleven = '一二三四五六七八九十' + '一' // 11
    const twelve = '一二三四五六七八九十' + '一二' // 12
    expect(rejectProse(eleven, RULE)).toBe(false)
    expect(rejectProse(twelve, RULE)).toBe(true)
  })
  it('passes non-CJK queries regardless of length', () => {
    expect(rejectProse('opencode-ai-cli-version-update-notes-very-long-name', RULE)).toBe(false)
  })
  it('dotExempt: passes queries containing a dot', () => {
    expect(rejectProse('年度报告.docx', RULE)).toBe(false)
    expect(rejectProse('一二三四五六七八九十.tex', RULE)).toBe(false)
  })
  it('slashExempt: passes queries containing a slash', () => {
    expect(rejectProse('文档/2024年度财务报告修订版', RULE)).toBe(false)
    expect(rejectProse('2024年度财务报告修订版\\备份', RULE)).toBe(false)
  })
  it('disabled rule always passes', () => {
    expect(rejectProse('opencode-ai/cli最新版本更新了哪些内容', { ...RULE, enabled: false })).toBe(
      false,
    )
  })
})

describe('rejectInvalidChar', () => {
  it('rejects each Windows invalid char', () => {
    for (const ch of '<>:"|?*') expect(rejectInvalidChar('a' + ch + 'b', true)).toBe(true)
  })
  it('passes slashes and dots', () => {
    expect(rejectInvalidChar('src/foo.ts', true)).toBe(false)
    expect(rejectInvalidChar('src\\foo', true)).toBe(false)
  })
  it('disabled rule passes', () => {
    expect(rejectInvalidChar('a|b', false)).toBe(false)
  })
})

describe('shouldFastReject', () => {
  it('R0: empty query always passes', () => {
    expect(shouldFastReject('', FAST_REJECT_PRESET)).toBe(false)
  })
  it('rejects prose or invalid chars', () => {
    expect(shouldFastReject('最新版本更新了哪些内容啊这次', FAST_REJECT_PRESET)).toBe(true)
    expect(shouldFastReject('npm|registry', FAST_REJECT_PRESET)).toBe(true)
  })
  it('slash-containing CJK prose passes layer 0 (slashExempt; index layer decides)', () => {
    expect(shouldFastReject('opencode-ai/cli最新版本更新了哪些内容', FAST_REJECT_PRESET)).toBe(
      false,
    )
  })
  it('passes ordinary file queries', () => {
    expect(shouldFastReject('src', FAST_REJECT_PRESET)).toBe(false)
    expect(shouldFastReject('package.json', FAST_REJECT_PRESET)).toBe(false)
    expect(shouldFastReject('需求', FAST_REJECT_PRESET)).toBe(false)
  })
})

describe('normalizeFastReject', () => {
  it('falls back to preset for undefined and empty', () => {
    expect(normalizeFastReject(undefined)).toEqual(FAST_REJECT_PRESET)
    expect(normalizeFastReject({})).toEqual(FAST_REJECT_PRESET)
  })
  it('fills missing subfields from preset', () => {
    expect(normalizeFastReject({ cjkProse: { minLength: 16 } })).toEqual({
      ...FAST_REJECT_PRESET,
      cjkProse: { ...FAST_REJECT_PRESET.cjkProse, minLength: 16 },
    })
  })
  it('preserves complete values', () => {
    const full = {
      cjkProse: { enabled: false, minLength: 20, dotExempt: false, slashExempt: false },
      invalidChar: { enabled: false },
      indexFastMiss: { enabled: false },
      segmentFastMiss: { enabled: false },
      emptyQuery: 'show-all',
    }
    expect(normalizeFastReject(full)).toEqual(full)
  })
  it('fills segmentFastMiss and emptyQuery from preset when missing', () => {
    const partial = {
      cjkProse: { enabled: true, minLength: 12, dotExempt: true, slashExempt: true },
      invalidChar: { enabled: true },
      indexFastMiss: { enabled: true },
    }
    expect(normalizeFastReject(partial)).toEqual(FAST_REJECT_PRESET)
  })
})
