import { createHash } from 'node:crypto'
import type { FileMap } from './model.js'

/** 内容 sha256（hex）。 */
export function sha256(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex')
}

/** 文件集 → hash 映射；null（缺失）不出现于结果。 */
export function hashFiles(files: FileMap): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [name, content] of Object.entries(files)) {
    if (content !== null) out[name] = sha256(content)
  }
  return out
}

export type Decision =
  { kind: 'no-change' } | { kind: 'push' } | { kind: 'pull' } | { kind: 'conflict' }

/**
 * 快进合并决策：以 baseline 为锚做三方对比（文件名并集，缺失视为"不存在"）。
 * 一方未变 → 用另一方（快进）；两边都变 → 冲突。
 */
export function decide(
  local: FileMap,
  remote: FileMap,
  baseline: Record<string, string> | null,
): Decision {
  const localHashes = hashFiles(local)
  const remoteHashes = hashFiles(remote)
  const names = new Set([
    ...Object.keys(localHashes),
    ...Object.keys(remoteHashes),
    ...Object.keys(baseline ?? {}),
  ])
  if (baseline === null) {
    // 从未同步（基线 null）：无三方锚点，双方一致 → 首次推送；否则无法判定 → 冲突
    const identical = [...names].every((n) => localHashes[n] === remoteHashes[n])
    return identical ? { kind: 'push' } : { kind: 'conflict' }
  }
  const localChanged = [...names].some((n) => localHashes[n] !== baseline[n])
  const remoteChanged = [...names].some((n) => remoteHashes[n] !== baseline[n])
  if (localChanged && remoteChanged) return { kind: 'conflict' }
  if (remoteChanged) return { kind: 'pull' }
  if (localChanged) return { kind: 'push' }
  return { kind: 'no-change' }
}
