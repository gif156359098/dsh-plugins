import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dump, load } from 'js-yaml'
import { isEntryConflict, MCP_CLIENT_NAME, normalizeEntry, type McpServerEntry } from './model.js'

export const BLOCK_START = '# ── dsh-mcp-manager managed (start) ──'
export const BLOCK_END = '# ── dsh-mcp-manager managed (end) ──'
export const BACKUP_SUFFIX = '.dsh-mcp-manager.bak'

export interface PatchSnapshot {
  managed: McpServerEntry[]
  external: McpServerEntry[]
  fileOk: boolean
  fileError?: string
}

export type PatchResult = { ok: true; snapshot: PatchSnapshot } | { ok: false; error: string }

function toPatchRow(entry: McpServerEntry): Record<string, unknown> {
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
  return { id: entry.id, name: MCP_CLIENT_NAME, config }
}

function renderBlock(entries: McpServerEntry[]): string {
  // 空列表不渲染区块：裸 `[]` 只有作为文档主体（文件开头）才是合法 YAML，
  // 位于手写条目之后会变成孤立的流式序列，整文件解析失败（坏文件只读态）。
  if (entries.length === 0) return ''
  const rows: unknown[] = []
  // 所有条目（含 disabled）都保留完整 config 进 insert，disabled 条目再追加独立
  // 标记行，保证 read() 后 managed 仍能还原完整条目（仅 config 无法 round-trip）。
  if (entries.length) rows.push({ insert: entries.map(toPatchRow) })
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
    if (typeof r.disabled === 'boolean' && typeof r.id === 'string') disabledIds.add(r.id)
  }
  const entries: McpServerEntry[] = []
  for (const row of rows) {
    if (typeof row !== 'object' || row === null) return null
    const r = row as Record<string, unknown>
    if (typeof r.disabled === 'boolean' && typeof r.id === 'string') continue
    if (!Array.isArray(r.insert)) return null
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
  }
  return entries
}

function parseAll(content: string): { snapshot: PatchSnapshot } | { error: string } {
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
    return { snapshot: { managed: managed ?? [], external: [], fileOk: true } }
  }
  if (!Array.isArray(rows)) return { error: 'top-level YAML must be an array' }
  const managedIds = new Set((managed ?? []).map((e) => e.id))
  const external: McpServerEntry[] = []
  const externalDisabled = new Set<string>()
  // 第一遍收集外部 disabled 标记（与 parseBlock 同款，不依赖行顺序）
  for (const row of rows) {
    if (typeof row !== 'object' || row === null) continue
    const r = row as Record<string, unknown>
    if (typeof r.disabled === 'boolean' && typeof r.id === 'string' && !managedIds.has(r.id)) {
      externalDisabled.add(r.id)
    }
  }
  // 第二遍处理 insert 条目
  for (const row of rows) {
    if (typeof row !== 'object' || row === null) continue
    const r = row as Record<string, unknown>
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
  return { snapshot: { managed: managed ?? [], external, fileOk: true } }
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
    if (!existsSync(filePath)) return { managed: [], external: [], fileOk: true }
    let content: string
    try {
      content = readFileSync(filePath, 'utf8')
    } catch (err) {
      return { managed: [], external: [], fileOk: false, fileError: String(err) }
    }
    const parsed = parseAll(content)
    if ('error' in parsed)
      return { managed: [], external: [], fileOk: false, fileError: parsed.error }
    return parsed.snapshot
  }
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
    atomicWrite(replaceBlock(content, renderBlock(next)))
    return { ok: true, snapshot: read() }
  }
  const deleteEntry = (id: string): PatchResult => {
    const content = existsSync(filePath) ? readFileSync(filePath, 'utf8') : ''
    if (content && 'error' in parseAll(content))
      return { ok: false, error: '配置文件无法解析，已拒绝写入' }
    // 文件不存在或内容为空（无信息量）时不创建空备份
    if (content.trim() !== '') ensureBackup(content)
    const snap = parseAll(content)
    const managed = 'error' in snap ? [] : snap.snapshot.managed
    const next = managed.filter((e) => e.id !== id)
    if (next.length === managed.length) return { ok: false, error: `条目不存在: ${id}` }
    atomicWrite(replaceBlock(content, renderBlock(next)))
    return { ok: true, snapshot: read() }
  }
  /**
   * 接管外部条目：把区块外手写/官方配置的 insert 条目复制进托管区块（同 id，
   * 保留原 disabled 状态），并在区块外追加官方 disabled 标记行
   * `- id: <id>\n  disabled: true`，使 dsh 不再加载原 insert——同一 id 由托管
   * 区块生效，避免重复注册。手写内容本身不被修改。
   * 删除托管条目后，原外部 insert 仍被 disabled 行压制，条目回到外部列表
   * （带「已禁用」徽标），行为可预期。
   */
  const adoptEntry = (id: string): PatchResult => {
    const content = existsSync(filePath) ? readFileSync(filePath, 'utf8') : ''
    if (content && 'error' in parseAll(content))
      return { ok: false, error: '配置文件无法解析，已拒绝写入' }
    const snap = parseAll(content)
    if ('error' in snap) return { ok: false, error: snap.error }
    const { managed, external } = snap.snapshot
    const entry = external.find((e) => e.id === id)
    if (entry === undefined) return { ok: false, error: `外部条目不存在: ${id}` }
    const conflict = isEntryConflict(entry, managed)
    if (conflict) {
      return {
        ok: false,
        error:
          conflict.field === 'serverName'
            ? `serverName 已存在: ${entry.serverName}`
            : `id 已存在: ${entry.id}`,
      }
    }
    // 文件不存在或内容为空（无信息量）时不创建空备份
    if (content.trim() !== '') ensureBackup(content)
    const next = managed.concat(entry)
    let nextContent = replaceBlock(content, renderBlock(next))
    // 原条目未被禁用时才需要追加 disabled 标记（external 的 disabled 来自
    // 区块外已有的 disabled 行，此时原 insert 已被压制，追加会重复）
    if (!entry.disabled) {
      nextContent = `${nextContent.replace(/\s*$/, '')}\n- id: ${id}\n  disabled: true\n`
    }
    atomicWrite(nextContent)
    return { ok: true, snapshot: read() }
  }
  return { read, saveEntry, deleteEntry, adoptEntry }
}
