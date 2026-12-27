// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  defaultEngineState,
  normalizeEngineState,
  readEngineState,
  writeEngineStateAtomic,
} from '../src/engine/state.js'

const dirs: string[] = []
function tmpDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'dsh-fastsh-state-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('engine state', () => {
  it('tolerates missing or corrupt state files', () => {
    const dir = tmpDir()
    expect(readEngineState(path.join(dir, 'missing.json'))).toEqual(defaultEngineState())
    const corrupt = path.join(dir, 'corrupt.json')
    writeFileSync(corrupt, '{not json', 'utf8')
    expect(readEngineState(corrupt)).toEqual(defaultEngineState())
  })

  it('normalizes unknown shapes and keeps one history entry', () => {
    const state = normalizeEngineState({
      active: { version: '2.0.3', sha256: 'abc', installedAt: 'now', source: 'github' },
      history: ['2.0.2', '2.0.2', 42, '2.0.1'],
      versions: {
        '2.0.3': { sha256: 'abc' },
        '2.0.2': { sha256: 'def' },
        bad: { sha256: 123 },
      },
    })
    expect(state.active?.version).toBe('2.0.3')
    expect(state.history).toEqual(['2.0.2'])
    expect(Object.keys(state.versions).sort()).toEqual(['2.0.2', '2.0.3'])
    expect(normalizeEngineState(null)).toEqual(defaultEngineState())
  })

  it('writes state atomically and leaves no temp file', () => {
    const dir = tmpDir()
    const file = path.join(dir, 'nested', 'current.json')
    const state = {
      active: { version: '2.0.3', sha256: 'abc', installedAt: 'now', source: 'github' },
      history: ['2.0.2'],
      versions: {
        '2.0.3': { version: '2.0.3', sha256: 'abc', installedAt: 'now', source: 'github' },
      },
    }
    writeEngineStateAtomic(file, state)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(state)
    expect(readEngineState(file)).toEqual(state)
  })
})
