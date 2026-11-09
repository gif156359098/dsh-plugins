import { describe, expect, it, vi } from 'vitest'
import {
  executePhrase,
  pickPhraseAction,
  type ExecutePhraseArgs,
  type TokenSpan,
} from '../src/client/run-phrase.js'

const span = { from: 0, to: 0 } as unknown as TokenSpan

function setup(overrides: Partial<ExecutePhraseArgs> = {}) {
  const insertText = vi.fn(() => true)
  const submit = vi.fn()
  const captureInsertion = vi.fn(() => span)
  const args: ExecutePhraseArgs = {
    phase: 'plain',
    text: 'hello',
    mode: 'insert',
    span: null,
    captureInsertion,
    insertText,
    submit,
    ...overrides,
  }
  return { args, insertText, submit, captureInsertion }
}

describe('pickPhraseAction', () => {
  it('prefers the row action, then the fallback', () => {
    expect(pickPhraseAction('send', 'insert')).toBe('send')
    expect(pickPhraseAction(undefined, 'send')).toBe('send')
  })
})

describe('executePhrase', () => {
  it('reports busy without touching the composer while not plain', () => {
    const { args, insertText, submit } = setup({ phase: 'running' })
    expect(executePhrase(args)).toBe('busy')
    expect(insertText).not.toHaveBeenCalled()
    expect(submit).not.toHaveBeenCalled()
  })

  it('captures an insertion point when none was recorded', () => {
    const { args, insertText, captureInsertion } = setup()
    expect(executePhrase(args)).toBe('ok')
    expect(captureInsertion).toHaveBeenCalledTimes(1)
    expect(insertText).toHaveBeenCalledWith('hello', span)
  })

  it('reports insert-failed without submitting', () => {
    const { args, submit } = setup({ insertText: () => false })
    expect(executePhrase(args)).toBe('insert-failed')
    expect(submit).not.toHaveBeenCalled()
  })

  it('submits only in send mode', () => {
    const inserted = setup({ mode: 'insert' })
    expect(executePhrase(inserted.args)).toBe('ok')
    expect(inserted.submit).not.toHaveBeenCalled()

    const sent = setup({ mode: 'send' })
    expect(executePhrase(sent.args)).toBe('ok')
    expect(sent.submit).toHaveBeenCalledTimes(1)
  })

  it('uses the captured span when present', () => {
    const { args, captureInsertion } = setup({ span })
    executePhrase(args)
    expect(captureInsertion).not.toHaveBeenCalled()
  })
})
