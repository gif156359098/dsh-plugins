import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dump, load } from 'js-yaml'
import { isEntryConflict, MCP_CLIENT_NAME, normalizeEntry, type McpServerEntry } from './model.js'

export const BLOCK_START = '# ── dsh-mcp-manager managed (start) ──'
export const BLOCK_END = '# ── dsh-mcp-manager managed (end) ──'
export const BACKUP_SUFFIX = '.dsh-mcp-manager.bak'

/**
 * 统一快照：`entries` 是 `~/.dsh/cordis.patch.yml` 中**全部** MCP 服务器条目
 * （托管区块内 + 区块外手写/官方配置的 insert 子项与独立条目合并，同 id 时
 * 区块内优先）。插件对用户不区分「托管内/外」——所有条目统一展示、统一编辑；
 * 编辑/删除时把目标条目物理移入托管区块（区块外原位置删除），数据始终只保留
 * 一份在官方配置文件里，不会产生重复 loader entry id。
 */
export interface PatchSnapshot {
  entries: McpServerEntry[]
  fileOk: boolean
  fileError?: string
}

export type PatchResult = { ok: true; snapshot: PatchSnapshot } | { ok: false; error: string }

function toConfig(entry: McpServerEntry): Record<string, unknown> {
  const config: Record<string, unknown> = {
    serverName: entry.serverName,
    transport: entry.transport,
  }
  if (entry.transport === 'stdio') {
    config.command = entry.command
    if (entry.args.length) config.args = entry.args
    if (Object.keys(entry.env).length) config.env = entry.env
    if (entry.cwd) config.cwd = entry.cwd
  } else {
    config.url = entry.url
    if (Object.keys(entry.headers).length) config.headers = entry.headers
  }
  if (entry.toolCallTimeoutMs !== 60000) config.toolCallTimeoutMs = entry.toolCallTimeoutMs
  if (entry.failOnStartupError) config.failOnStartupError = true
  const re = entry.reconnect
  const reconnect: Record<string, unknown> = {}
  if (re.enabled !== true) reconnect.enabled = re.enabled
  if (re.initialDelayMs !== 500) reconnect.initialDelayMs = re.initialDelayMs
  if (re.maxDelayMs !== 30000) reconnect.maxDelayMs = re.maxDelayMs
  if (re.maxAttempts !== 10) reconnect.maxAttempts = re.maxAttempts
  if (Object.keys(reconnect).length) config.reconnect = reconnect
  // 兜底：normalizeEntry 已保证 stdio 必有 command、streamable-http 必有 url，
  // 此处再滤掉 undefined，避免 js-yaml 把 undefined 序列化为 null 破坏 round-trip。
  for (const key of Object.keys(config)) {
    if (config[key] === undefined) delete config[key]
  }
  return config
}

/** insert 子项行：托管区块内条目的唯一形态（区块外同 id 条目已物理移除，无重复）。 */
function toPatchRow(entry: McpServerEntry): Record<string, unknown> {
  return { id: entry.id, name: MCP_CLIENT_NAME, config: toConfig(entry) }
}

function renderBlock(entries: McpServerEntry[]): string {
  // 空列表不渲染区块：裸 `[]` 只有作为文档主体（文件开头）才是合法 YAML，
  // 位于手写条目之后会变成孤立的流式序列，整文件解析失败（坏文件只读态）。
  if (entries.length === 0) return ''
  const rows: unknown[] = []
  // 所有条目（含 disabled）都保留完整 config 进 insert，disabled 条目再追加独立
  // 标记行，保证 read() 后仍能还原完整条目（仅 config 无法 round-trip）。
  rows.push({ insert: entries.map(toPatchRow) })
  for (const e of entries.filter((x) => x.disabled)) rows.push({ id: e.id, disabled: true })
  const body = dump(rows, { lineWidth: -1, noRefs: true }).replace(/\n$/, '')
  return `${BLOCK_START}\n${body}\n${BLOCK_END}`
}

function extractBlock(content: string): string | null {
  const start = content.indexOf(BLOCK_START)
  if (start < 0) return null
  const end = content.indexOf(BLOCK_END, start + BLOCK_START.length)
  if (end < 0) return null
  return content.slice(start, end + BLOCK_END.length)
}

/** 解析区块文本为条目数组；结构不符返回 null（上层按坏文件处理）。 */
function parseBlock(text: string): McpServerEntry[] | null {
  const inner = text.slice(BLOCK_START.length, text.length - BLOCK_END.length).trim()
  if (!inner) return []
  let rows: unknown
  try {
    rows = load(inner)
  } catch {
    return null
  }
  if (!Array.isArray(rows)) return null
  // 第一遍先收集 disabled 标记（标记行可能位于 insert 行之前或之后，不能依赖顺序）
  const disabledIds = new Set<string>()
  for (const row of rows) {
    if (typeof row !== 'object' || row === null) continue
    const r = row as Record<string, unknown>
    if (typeof r.disabled === 'boolean' && typeof r.id === 'string' && r.config === undefined)
      disabledIds.add(r.id)
  }
  const entries: McpServerEntry[] = []
  for (const row of rows) {
    if (typeof row !== 'object' || row === null) return null
    const r = row as Record<string, unknown>
    // disabled 标记行（无 config 无 insert）：跳过
    if (
      typeof r.disabled === 'boolean' &&
      typeof r.id === 'string' &&
      r.config === undefined &&
      !Array.isArray(r.insert)
    )
      continue
    if (Array.isArray(r.insert)) {
      for (const item of r.insert) {
        if (typeof item !== 'object' || item === null) return null
        const it = item as Record<string, unknown>
        const normalized = normalizeEntry({
          ...((it.config ?? {}) as object),
          id: it.id,
        })
        if ('error' in normalized) return null
        entries.push({ ...normalized.value, disabled: disabledIds.has(String(it.id)) })
      }
      continue
    }
    // 修改行（旧版生成的 `- id: x + config + disabled`）：兼容读取，按条目处理
    if (typeof r.id === 'string' && r.config !== undefined) {
      const normalized = normalizeEntry({ ...((r.config ?? {}) as object), id: r.id })
      if ('error' in normalized) return null
      entries.push({ ...normalized.value, disabled: r.disabled === true })
      continue
    }
    return null
  }
  return entries
}

// ---- 区块外条目的文本级物理移除 ----

const isBlank = (l: string): boolean => l.trim() === ''
const indentOf = (l: string): number => l.length - l.trimStart().length
const isTopEntry = (l: string): boolean =>
  !isBlank(l) && indentOf(l) === 0 && /^-\s+/.test(l.trimStart())

/** 从 `- id: xxx` 行解析 id（去引号）；非 id 行返回 null。 */
function dashId(line: string): string | null {
  const m = /^-\s+id:\s*(.+)$/.exec(line.trimStart())
  if (!m) return null
  let v = m[1].trim()
  if (v.length >= 2) {
    const q = v[0]
    if ((q === '"' || q === "'") && v.endsWith(q)) v = v.slice(1, -1)
  }
  return v
}

/** 收敛连续空行为至多 1 个，并去掉文件首尾空行。 */
function collapseBlankLines(lines: string[]): string[] {
  const out: string[] = []
  let prevBlank = true
  for (const l of lines) {
    if (isBlank(l)) {
      if (prevBlank) continue
      prevBlank = true
      out.push('')
    } else {
      prevBlank = false
      out.push(l)
    }
  }
  if (out.length > 0 && out[out.length - 1] === '') out.pop()
  return out
}

/**
 * 从 patch 文本中物理移除 id 匹配的条目（区块外形态）：
 * - 顶层 insert 数组中的子项（子项块删除；insert 变空则整个顶层行删除）
 * - 顶层独立条目 / disabled 标记行（`- id: <id>` 块整体删除）
 * 其余内容（注释、其他 insert 子项、其他条目）逐字节保留；空行收敛为至多 1 个。
 * 调用方保证 content 不含托管区块（区块由 renderBlock 全权渲染）。
 */
export function removeEntryFromText(content: string, id: string): string {
  const lines = content.split('\n')
  const n = lines.length
  const topIdx: number[] = []
  for (let i = 0; i < n; i++) if (isTopEntry(lines[i])) topIdx.push(i)
  const nextTop = (i: number): number => {
    for (const k of topIdx) if (k > i) return k
    return n
  }
  const drop = new Set<number>()
  const dropRange = (a: number, b: number): void => {
    for (let k = a; k < b; k++) drop.add(k)
  }
  for (const i of topIdx) {
    const trimmed = lines[i].trimStart()
    const end = nextTop(i)
    if (trimmed.startsWith('- insert:')) {
      // 子项行（缩进 > 0 且以 - 开头）
      const childStarts: number[] = []
      for (let j = i + 1; j < end; j++) {
        const l = lines[j]
        if (isBlank(l)) continue
        if (indentOf(l) > 0 && /^-\s+/.test(l.trimStart())) childStarts.push(j)
      }
      let removedAny = false
      for (let c = 0; c < childStarts.length; c++) {
        const s = childStarts[c]
        const e = c + 1 < childStarts.length ? childStarts[c + 1] : end
        const v = dashId(lines[s])
        if (v !== null && v === id) {
          dropRange(s, e)
          removedAny = true
        }
      }
      // insert 内已无任何子项 → 整个顶层行删除
      if (removedAny) {
        const remaining = childStarts.some((s) => !drop.has(s))
        if (!remaining) dropRange(i, end)
      }
    } else {
      const v = dashId(trimmed)
      if (v !== null && v === id) dropRange(i, end)
    }
  }
  return collapseBlankLines(lines.filter((_, k) => !drop.has(k))).join('\n')
}

interface Parsed {
  /** 区块内条目（受管，渲染进区块） */
  managed: McpServerEntry[]
  /** 区块外条目（手写/官方配置，只读展示，编辑即移入区块） */
  external: McpServerEntry[]
  /** 合并去重后的全部条目（同 id 区块内优先） */
  entries: McpServerEntry[]
}

function parseAll(content: string): { snapshot: Parsed } | { error: string } {
  const block = extractBlock(content)
  const managed = block === null ? [] : parseBlock(block)
  if (block !== null && managed === null) return { error: 'managed block is malformed' }
  let rows: unknown
  try {
    rows = load(content)
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) }
  }
  if (rows === null || rows === undefined) {
    // 空文件 / 纯注释 / 显式 null：js-yaml 解析为空值而非数组，视为空快照
    // （与 saveEntry 对空文件的放行行为对称），不判为坏文件。
    return {
      snapshot: { managed: managed ?? [], external: [], entries: managed ?? [] },
    }
  }
  if (!Array.isArray(rows)) return { error: 'top-level YAML must be an array' }
  const managedIds = new Set((managed ?? []).map((e) => e.id))
  const external: McpServerEntry[] = []
  const externalDisabled = new Set<string>()
  // 第一遍收集外部 disabled 标记（与 parseBlock 同款，不依赖行顺序；
  // 带 config 的独立条目自身携带 disabled 字段，不入此集合）
  for (const row of rows) {
    if (typeof row !== 'object' || row === null) continue
    const r = row as Record<string, unknown>
    if (
      typeof r.disabled === 'boolean' &&
      typeof r.id === 'string' &&
      r.config === undefined &&
      !managedIds.has(r.id)
    ) {
      externalDisabled.add(r.id)
    }
  }
  // 第二遍：insert 子项 + 顶层独立条目（`- id: x / name / config`）
  for (const row of rows) {
    if (typeof row !== 'object' || row === null) continue
    const r = row as Record<string, unknown>
    if (typeof r.id === 'string' && typeof r.name === 'string' && r.name === MCP_CLIENT_NAME) {
      if (managedIds.has(r.id)) continue
      const normalized = normalizeEntry({ ...((r.config ?? {}) as object), id: r.id })
      if ('error' in normalized) continue // 结构不符的外部条目跳过，不阻塞 UI
      external.push({
        ...normalized.value,
        disabled: r.disabled === true || externalDisabled.has(r.id),
      })
      continue
    }
    if (!Array.isArray(r.insert)) continue
    for (const item of r.insert) {
      if (typeof item !== 'object' || item === null) continue
      const it = item as Record<string, unknown>
      if (it.name !== MCP_CLIENT_NAME) continue
      if (typeof it.id !== 'string' || managedIds.has(it.id)) continue
      const normalized = normalizeEntry({ ...((it.config ?? {}) as object), id: it.id })
      if ('error' in normalized) continue // 结构不符的外部条目跳过，不阻塞 UI
      external.push({ ...normalized.value, disabled: externalDisabled.has(it.id) })
    }
  }
  // 合并去重：区块内优先（区块是插件写入的权威副本）
  const seen = new Set<string>()
  const entries: McpServerEntry[] = []
  for (const e of managed ?? []) {
    entries.push(e)
    seen.add(e.id)
  }
  for (const e of external) {
    if (seen.has(e.id)) continue
    entries.push(e)
    seen.add(e.id)
  }
  return { snapshot: { managed: managed ?? [], external, entries } }
}

function replaceBlock(content: string, block: string): string {
  const existing = extractBlock(content)
  // 区块存在 → 直接替换（block 可能为空串：删除区块本身）
  if (existing !== null) return content.replace(existing, block)
  // 无区块且新块为空 → 内容原样返回
  if (block === '') return content
  const trimmed = content.trimEnd()
  // 空快照内容（[] / null / ~ / 纯注释，load 结果为空或非数组）不能走「追加区块」
  // 路径：流式序列/空标量后直接跟块序列是非法的，js-yaml 重解析报
  // "end of the stream or a document separator is expected"，使整个文件（含区块外
  // 手写条目）进入坏文件只读态。此类内容一律按空文件整体替换为头部注释 + 区块。
  let appendable = trimmed.length > 0
  if (appendable) {
    try {
      const parsed = load(content)
      appendable = Array.isArray(parsed) && parsed.length > 0
    } catch {
      appendable = false
    }
  }
  return appendable
    ? `${trimmed}\n\n${block}\n`
    : `# dsh-mcp-manager — MCP server configuration, managed by the settings card\n${block}\n`
}

/** 剔除托管区块后，把所有将写入区块的条目 id 从区块外文本中物理移除。 */
function purgeOutside(content: string, ids: Iterable<string>): string {
  const block = extractBlock(content)
  const outside = block === null ? content : content.replace(block, '')
  let next = outside
  for (const id of ids) next = removeEntryFromText(next, id)
  return next
}

export function createPatchStore(filePath: string) {
  const ensureBackup = (content: string): void => {
    const bak = filePath + BACKUP_SUFFIX
    if (existsSync(bak)) return
    writeFileSync(bak, content, 'utf8')
  }
  const atomicWrite = (content: string): void => {
    const tmp = filePath + '.tmp'
    writeFileSync(tmp, content, 'utf8')
    renameSync(tmp, filePath)
  }
  const read = (): PatchSnapshot => {
    if (!existsSync(filePath)) return { entries: [], fileOk: true }
    let content: string
    try {
      content = readFileSync(filePath, 'utf8')
    } catch (err) {
      return { entries: [], fileOk: false, fileError: String(err) }
    }
    const parsed = parseAll(content)
    if ('error' in parsed) return { entries: [], fileOk: false, fileError: parsed.error }
    return { entries: parsed.snapshot.entries, fileOk: true }
  }
  /**
   * 保存（新增/编辑/启用/禁用）条目。目标条目无论当前在区块内还是区块外，
   * 一律：区块外物理移除 → 区块内重渲染（唯一副本）。区块外其余条目不动。
   */
  const saveEntry = (entry: McpServerEntry, conflictWith: McpServerEntry[]): PatchResult => {
    const normalized = normalizeEntry(entry)
    if ('error' in normalized) return { ok: false, error: normalized.error }
    const conflict = isEntryConflict(normalized.value, conflictWith)
    if (conflict) {
      const message =
        conflict.field === 'id'
          ? `id 已存在: ${entry.id}`
          : `serverName 已存在: ${entry.serverName}`
      return { ok: false, error: message }
    }
    const content = existsSync(filePath) ? readFileSync(filePath, 'utf8') : ''
    if (content && 'error' in parseAll(content)) {
      return { ok: false, error: '配置文件无法解析，已拒绝写入' }
    }
    // 文件不存在或内容为空（无信息量）时不创建空备份
    if (content.trim() !== '') ensureBackup(content)
    const snap = parseAll(content)
    const managed = 'error' in snap ? [] : snap.snapshot.managed
    const next = managed.filter((e) => e.id !== entry.id).concat(normalized.value)
    const outside = purgeOutside(content, [entry.id, ...next.map((e) => e.id)])
    atomicWrite(replaceBlock(outside, renderBlock(next)))
    return { ok: true, snapshot: read() }
  }
  /** 删除条目：区块外物理移除 + 区块内移除（任何位置都不再保留）。 */
  const deleteEntry = (id: string): PatchResult => {
    const content = existsSync(filePath) ? readFileSync(filePath, 'utf8') : ''
    if (content && 'error' in parseAll(content))
      return { ok: false, error: '配置文件无法解析，已拒绝写入' }
    // 文件不存在或内容为空（无信息量）时不创建空备份
    if (content.trim() !== '') ensureBackup(content)
    const snap = parseAll(content)
    const entries = 'error' in snap ? [] : snap.snapshot.entries
    if (!entries.some((e) => e.id === id)) return { ok: false, error: `条目不存在: ${id}` }
    const managed = 'error' in snap ? [] : snap.snapshot.managed
    const next = managed.filter((e) => e.id !== id)
    const outside = purgeOutside(content, [id])
    atomicWrite(replaceBlock(outside, renderBlock(next)))
    return { ok: true, snapshot: read() }
  }
  return { read, saveEntry, deleteEntry }
}
