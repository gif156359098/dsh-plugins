import type { Outcome, OutcomeError } from './types.js'

/** 与官方 ContentBlock 的 text 分支结构兼容。 */
export interface TextBlock {
  type: 'text'
  text: string
}

export function textBlocks(text: string): TextBlock[] {
  return [{ type: 'text', text }]
}

export function clip(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  return text.slice(0, maxChars) + `\n... [${text.length - maxChars} more chars]`
}

export function renderOutcome<T>(value: Outcome<T>, renderData: (data: T) => string): TextBlock[] {
  if (value.ok) return textBlocks(renderData(value.data))
  return textBlocks(renderFailure(value.error))
}

export function renderFailure(error: OutcomeError): string {
  const lines = [`✗ ${error.code}: ${error.message}`]
  const details = error.details
  if (details !== null && typeof details === 'object') {
    const record = details as Record<string, unknown>
    const stdout = typeof record.stdout === 'string' ? record.stdout : undefined
    const stderr = typeof record.stderr === 'string' ? record.stderr : undefined
    if (stdout !== undefined || stderr !== undefined) {
      if (stdout !== undefined && stdout !== '') lines.push(clip(stdout, 4000))
      if (stderr !== undefined && stderr !== '') lines.push('[stderr]', clip(stderr, 2000))
      const rest = Object.fromEntries(
        Object.entries(record).filter(([key]) => key !== 'stdout' && key !== 'stderr'),
      )
      if (Object.keys(rest).length > 0) lines.push(clip(JSON.stringify(rest), 2000))
      return lines.join('\n')
    }
  }
  if (details !== undefined) lines.push(clip(JSON.stringify(details, null, 2), 4000))
  return lines.join('\n')
}
