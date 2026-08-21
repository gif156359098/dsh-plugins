import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { UsageRecord } from './pricing'

export const LEDGER_VERSION = 1

export interface LedgerRow extends UsageRecord {
  v: number
}

export function encodeRow(row: LedgerRow): string {
  return JSON.stringify(row)
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

export function decodeLine(line: string): LedgerRow | null {
  const text = line.trim()
  if (text.length === 0) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (!isRecord(parsed)) return null
  if (parsed.v !== LEDGER_VERSION) return null
  const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : Number.NaN)
  const time = num(parsed.time)
  const input = num(parsed.input)
  const cacheRead = num(parsed.cacheRead)
  const output = num(parsed.output)
  const reasoning = num(parsed.reasoning)
  const cacheWrite = num(parsed.cacheWrite)
  if (!Number.isFinite(time) || time < 0) return null
  if (
    typeof parsed.session !== 'string' ||
    typeof parsed.provider !== 'string' ||
    typeof parsed.model !== 'string'
  )
    return null
  const safe = (n: number): number => (Number.isFinite(n) && n >= 0 ? n : 0)
  return {
    v: LEDGER_VERSION,
    time,
    session: parsed.session,
    provider: parsed.provider,
    model: parsed.model,
    input: safe(input),
    cacheRead: safe(cacheRead),
    output: safe(output),
    reasoning: safe(reasoning),
    cacheWrite: safe(cacheWrite),
  }
}

export class Ledger {
  constructor(private readonly filePath: string) {}

  async append(row: LedgerRow): Promise<boolean> {
    try {
      await mkdir(dirname(this.filePath), { recursive: true })
      await appendFile(this.filePath, encodeRow(row) + '\n', 'utf8')
      return true
    } catch {
      return false
    }
  }

  async readAll(): Promise<{ rows: LedgerRow[]; corrupted: number }> {
    let text = ''
    try {
      text = await readFile(this.filePath, 'utf8')
    } catch {
      return { rows: [], corrupted: 0 }
    }
    const rows: LedgerRow[] = []
    let corrupted = 0
    for (const line of text.split('\n')) {
      const row = decodeLine(line)
      if (row === null) {
        if (line.trim().length > 0) corrupted += 1
      } else {
        rows.push(row)
      }
    }
    return { rows, corrupted }
  }

  async prune(beforeMs: number): Promise<number> {
    const { rows, corrupted } = await this.readAll()
    const kept = rows.filter((r) => r.time >= beforeMs)
    const removed = rows.length - kept.length
    if (removed === 0) return 0
    const text = kept.map(encodeRow).join('\n') + (kept.length > 0 ? '\n' : '')
    await writeFile(this.filePath, text, 'utf8')
    return removed + corrupted
  }
}
