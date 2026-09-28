// 多帧 zstd 遍历。Node 的 zstdDecompressSync / createZstdDecompress **只解第一帧**
// （实测：733 KB / 289 帧的文件，单帧解压只吐出 209 字节的 header 行），所以必须自己按 magic 切帧。
// 伪 magic 命中（按全语料 688 MB 估算约 0.17 次）会让切片解码失败，此时合并到更宽的候选边界重试。
import { zstdDecompressSync } from 'node:zlib'

const MAGIC = [0x28, 0xb5, 0x2f, 0xfd]
const MAX_MERGE = 4

/** 返回每个候选帧起点（zstd magic 的字节偏移）。 */
export function splitFrames(raw: Buffer): number[] {
  const offsets: number[] = []
  for (let i = 0; i + 4 <= raw.length; i++) {
    if (
      raw[i] === MAGIC[0] &&
      raw[i + 1] === MAGIC[1] &&
      raw[i + 2] === MAGIC[2] &&
      raw[i + 3] === MAGIC[3]
    ) {
      offsets.push(i)
    }
  }
  return offsets
}

export interface DecodeResult {
  text: string
  frames: number
  badFrames: number
}

/**
 * 顺序解出所有帧并拼成文本。坏帧只计数、不抛、不阻断后续帧
 * （spec §11：「帧切片解码失败」→ 合并重试，仍失败计入 badFrames 并告警）。
 */
export function decodeFrames(raw: Buffer): DecodeResult {
  const offsets = splitFrames(raw)
  let text = ''
  let frames = 0
  let badFrames = 0
  let i = 0
  while (i < offsets.length) {
    let consumed = 0
    for (let span = 1; span <= MAX_MERGE && i + span <= offsets.length; span++) {
      const start = offsets[i]
      const end = i + span < offsets.length ? offsets[i + span] : raw.length
      try {
        text += zstdDecompressSync(raw.subarray(start, end)).toString('utf8')
        consumed = span
        frames += 1
        break
      } catch {
        /* 可能是伪 magic：换更宽的跨度再试 */
      }
    }
    if (consumed === 0) {
      badFrames += 1
      i += 1
    } else {
      i += consumed
    }
  }
  return { text, frames, badFrames }
}
