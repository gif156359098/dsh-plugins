// 文件系统发现 + 代际探测 + 头部读取。路径布局与官方 format.ts 同构：
//   <root>/<projectKey>/<sessionId>/session[.vN].jsonl.zstd
// 本模块只碰文件系统与纯解析，不依赖任何官方 service（spec §16.3 路线 B′）。
import { open, readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { headerFingerprint, type HeaderLike } from '../model'
import type { EventLike } from './extract'
import { decodeFrames } from './frame-decoder'

/** 已知代际白名单。出现白名单外的代际 ⇒ 拒绝该会话并在 UI 告警，绝不静默当 0 行（spec §11）。 */
export const KNOWN_GENERATIONS: ReadonlySet<number> = new Set([0, 2, 3, 4])

const FILENAME = /^session(?:\.v(\d+))?\.jsonl\.zstd$/
const HEADER_PREFIX_BYTES = 4096
const GEN_HEADER = 'session'

/** null = 不是会话日志文件名（拒绝前导零等非 canonical 写法）。 */
export function parseGeneration(filename: string): number | null {
  const m = FILENAME.exec(filename)
  if (m === null) return null
  if (m[1] === undefined) return 0
  if (/^0\d/.test(m[1])) return null
  const n = Number(m[1])
  return Number.isSafeInteger(n) ? n : null
}

export interface SessionFile {
  id: string
  path: string
  generation: number
  ino: number
  size: number
  /**
   * 毫秒精度的 mtime（**刻意不用纳秒**）。epoch 毫秒约 1.79e12，乘 1e6 得到的纳秒值
   * ~1.79e18 已越过 float64 安全整数上限 9.007e15 —— 那个量级的浮点间距是 256，
   * `ns + 1 === ns`，会让 touch 检测永久失效（P1 Task 5 实测踩到）。毫秒足够区分写入。
   */
  mtimeMs: number
}

export interface DiscoverResult {
  files: SessionFile[]
  /** 代际超出白名单的会话；调用方必须把它们标 failed 并在 UI 告警。 */
  unknown: Array<{ id: string; generation: number; path: string }>
  /**
   * 本次发现是否完整。**false 时调用方禁止写 tombstone**（spec §8：「未列出」≠「已删除」）——
   * readdir 失败会返回空列表，若据此清理孤儿会把整个索引删光。
   */
  complete: boolean
}

export async function discoverSessions(root: string): Promise<DiscoverResult> {
  const files: SessionFile[] = []
  const unknown: Array<{ id: string; generation: number; path: string }> = []
  let complete = true
  let projects: string[]
  try {
    projects = (await readdir(root, { withFileTypes: true }))
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
  } catch {
    return { files, unknown, complete: false }
  }
  for (const proj of projects) {
    const pdir = join(root, proj)
    let sessions: string[]
    try {
      sessions = (await readdir(pdir, { withFileTypes: true }))
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
    } catch {
      complete = false
      continue
    }
    for (const id of sessions) {
      const sdir = join(pdir, id)
      let names: string[]
      try {
        names = await readdir(sdir)
      } catch {
        continue
      }
      // 同一会话可能有两代并存（本机 23 个目录如此）：只取代际最高的那个
      let best: { name: string; generation: number } | null = null
      for (const name of names) {
        const gen = parseGeneration(name)
        if (gen === null) continue
        if (best === null || gen > best.generation) best = { name, generation: gen }
      }
      if (best === null) continue
      const path = join(sdir, best.name)
      if (!KNOWN_GENERATIONS.has(best.generation)) {
        unknown.push({ id, generation: best.generation, path })
        continue
      }
      try {
        const st = await stat(path)
        files.push({
          id,
          path,
          generation: best.generation,
          ino: Number(st.ino ?? 0),
          size: st.size,
          mtimeMs: st.mtimeMs,
        })
      } catch {
        continue
      }
    }
  }
  return { files, unknown, complete }
}

/** 只解第一帧拿 header（廉价：读前 4 KB）。文件太小/损坏/首行不是 header 时返回 null。 */
export async function readHeaderOnly(file: SessionFile): Promise<HeaderLike | null> {
  try {
    const fh = await open(file.path, 'r')
    try {
      const buf = Buffer.alloc(Math.min(HEADER_PREFIX_BYTES, Math.max(file.size, 1)))
      await fh.read(buf, 0, buf.length, 0)
      const { text } = decodeFrames(buf)
      const firstLine = text.split('\n')[0]
      if (firstLine === undefined || firstLine.length === 0) return null
      const parsed = JSON.parse(firstLine) as HeaderLike & { type?: string }
      return parsed.type === GEN_HEADER ? parsed : null
    } finally {
      await fh.close()
    }
  } catch {
    return null
  }
}

/** 继承前缀切点 = 最后一个 data.inherited === true 的 session/end-seed 的 seq + 1（spec §6 规则 3）。 */
export function inheritedCutOf(events: readonly EventLike[]): number {
  let cut = 0
  for (const ev of events) {
    if (ev.type !== 'session/end-seed') continue
    const flag = (ev.data as { inherited?: unknown } | undefined)?.inherited
    if (flag === true) cut = (ev.seq ?? 0) + 1
  }
  return cut
}

export interface ParsedLog {
  header: HeaderLike
  inheritedEventCount: number
  events: EventLike[]
  badFrames: number
}

/** 完整读取：解全部帧 → JSONL 逐行解析。坏帧只计数，已解出的行照常返回。 */
export async function readSessionLog(file: SessionFile): Promise<ParsedLog> {
  const raw = await readFile(file.path)
  const { text, badFrames } = decodeFrames(raw)
  const events: EventLike[] = []
  let header: HeaderLike = {}
  let sawHeader = false
  for (const line of text.split('\n')) {
    if (line.length < 8) continue
    let parsed: EventLike & { type?: string }
    try {
      parsed = JSON.parse(line) as EventLike & { type?: string }
    } catch {
      continue
    }
    if (!sawHeader && parsed.type === GEN_HEADER) {
      header = parsed as unknown as HeaderLike
      sawHeader = true
      continue
    }
    events.push(parsed)
  }
  return { header, inheritedEventCount: inheritedCutOf(events), events, badFrames }
}

/** 变更令牌 = (ino, size, mtimeMs) + header 指纹（spec §7.1）。 */
export function changeTokenOf(file: SessionFile, header: HeaderLike): string {
  return [file.ino, file.size, file.mtimeMs, headerFingerprint(header)].join('|')
}
