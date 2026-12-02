/**
 * 插件私有的状态存储。
 *
 * 官方 session.jsonl / 会话服务只读；这里只保存「会话 id → 标签」、自定义标签和
 * 保存视图。优先使用 DSH 运行时自带的 node:sqlite（官方 session persistence /
 * query 也用它），不可用时退回同目录的 state.json，保证旧宿主仍能加载。
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { DEFAULT_STATE, normalizeState, type NavigationState } from './data.js'

const SCHEMA_VERSION = 1

interface SqliteDatabase {
  exec(sql: string): void
  prepare(sql: string): SqliteStatement
  close(): void
}

interface SqliteStatement {
  all(...params: unknown[]): unknown[]
  get(...params: unknown[]): unknown
  run(...params: unknown[]): unknown
}

export interface StateStore {
  readonly backend: 'sqlite' | 'json'
  load(): Promise<NavigationState>
  save(state: NavigationState): Promise<void>
  close(): void
}

async function loadJson(filePath: string): Promise<NavigationState> {
  try {
    return normalizeState(JSON.parse(await readFile(filePath, 'utf8')) as unknown)
  } catch (error) {
    const code = (error as { code?: unknown }).code
    if (code !== 'ENOENT') {
      console.warn('[dsh-session-navigation] failed to read legacy state:', error)
    }
    return DEFAULT_STATE
  }
}

async function writeJson(filePath: string, state: NavigationState): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true })
  const temporary = `${filePath}.${process.pid}.tmp`
  await writeFile(temporary, JSON.stringify(state, null, 2), 'utf8')
  await rename(temporary, filePath)
}

class JsonStateStore implements StateStore {
  readonly backend = 'json' as const
  constructor(private readonly filePath: string) {}
  load(): Promise<NavigationState> {
    return loadJson(this.filePath)
  }
  async save(state: NavigationState): Promise<void> {
    await writeJson(this.filePath, state)
  }
  close(): void {}
}

class SqliteStateStore implements StateStore {
  readonly backend = 'sqlite' as const
  private last: NavigationState | null = null

  private constructor(
    private readonly db: SqliteDatabase,
    private readonly legacyPath: string,
  ) {}

  static async open(dbPath: string, legacyPath: string): Promise<SqliteStateStore> {
    const { DatabaseSync } = (await import('node:sqlite')) as {
      DatabaseSync: new (path: string) => SqliteDatabase
    }
    await mkdir(dirname(dbPath), { recursive: true })
    const db = new DatabaseSync(dbPath)
    db.exec('PRAGMA journal_mode = WAL;')
    db.exec('PRAGMA synchronous = NORMAL;')
    db.exec('PRAGMA busy_timeout = 5000;')
    db.exec(`
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS session_tags (
        session_id TEXT PRIMARY KEY,
        tag_id TEXT NOT NULL,
        confidence REAL NOT NULL,
        source TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        candidates_json TEXT,
        reason TEXT
      );
      CREATE TABLE IF NOT EXISTS custom_tags (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        short TEXT NOT NULL,
        color TEXT NOT NULL,
        position INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS saved_views (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        filters_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        position INTEGER NOT NULL
      );
    `)
    db.prepare('INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)').run(
      'schema_version',
      String(SCHEMA_VERSION),
    )
    return new SqliteStateStore(db, legacyPath)
  }

  private migrated(): boolean {
    const row = this.db
      .prepare('SELECT value FROM meta WHERE key = ?')
      .get('migrated_from_json') as { value?: unknown } | undefined
    return typeof row?.value === 'string' && row.value !== ''
  }

  async load(): Promise<NavigationState> {
    const hasRows = this.db.prepare('SELECT COUNT(*) AS count FROM session_tags').get() as
      { count?: unknown } | undefined
    if (!this.migrated() && Number(hasRows?.count ?? 0) === 0) {
      const legacy = await loadJson(this.legacyPath)
      if (
        Object.keys(legacy.tags).length > 0 ||
        legacy.customTags.length > 0 ||
        legacy.views.length > 0
      ) {
        await this.save(legacy)
        try {
          await rename(this.legacyPath, `${this.legacyPath}.migrated`)
        } catch (error) {
          console.warn('[dsh-session-navigation] failed to archive legacy state:', error)
        }
      }
      this.db
        .prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)')
        .run('migrated_from_json', new Date().toISOString())
    }
    const tags: Record<string, unknown> = {}
    const tagRows = this.db
      .prepare(
        'SELECT session_id, tag_id, confidence, source, updated_at, candidates_json, reason FROM session_tags',
      )
      .all() as Array<Record<string, unknown>>
    for (const row of tagRows) {
      const sessionId = row.session_id
      if (typeof sessionId !== 'string') continue
      let candidates: unknown
      if (typeof row.candidates_json === 'string') {
        try {
          candidates = JSON.parse(row.candidates_json) as unknown
        } catch {
          candidates = undefined
        }
      }
      tags[sessionId] = {
        tagId: row.tag_id,
        confidence: row.confidence,
        source: row.source,
        updatedAt: row.updated_at,
        ...(candidates === undefined ? {} : { candidates }),
        ...(typeof row.reason === 'string' ? { reason: row.reason } : {}),
      }
    }
    const customTags = this.db
      .prepare('SELECT id, label, short, color FROM custom_tags ORDER BY position ASC')
      .all() as Array<Record<string, unknown>>
    const views = this.db
      .prepare('SELECT id, name, filters_json, created_at FROM saved_views ORDER BY position ASC')
      .all() as Array<Record<string, unknown>>
    const state = normalizeState({
      version: 1,
      tags,
      customTags: customTags.map((row) => ({
        id: row.id,
        label: row.label,
        short: row.short,
        color: row.color,
      })),
      views: views.map((row) => {
        let filters: unknown = {}
        try {
          filters = JSON.parse(String(row.filters_json))
        } catch {
          filters = {}
        }
        return { id: row.id, name: row.name, filters, createdAt: row.created_at }
      }),
    })
    this.last = state
    return state
  }

  async save(state: NavigationState): Promise<void> {
    const previous = this.last
    const tags = state.tags
    const previousTags = previous?.tags ?? {}
    const upsertTag = this.db.prepare(`
      INSERT INTO session_tags (session_id, tag_id, confidence, source, updated_at, candidates_json, reason)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(session_id) DO UPDATE SET
        tag_id = excluded.tag_id,
        confidence = excluded.confidence,
        source = excluded.source,
        updated_at = excluded.updated_at,
        candidates_json = excluded.candidates_json,
        reason = excluded.reason
    `)
    const removeTag = this.db.prepare('DELETE FROM session_tags WHERE session_id = ?')
    this.db.exec('BEGIN IMMEDIATE')
    try {
      for (const [sessionId, assignment] of Object.entries(tags)) {
        if (
          previous !== null &&
          JSON.stringify(previousTags[sessionId]) === JSON.stringify(assignment)
        ) {
          continue
        }
        upsertTag.run(
          sessionId,
          assignment.tagId,
          assignment.confidence,
          assignment.source,
          assignment.updatedAt,
          assignment.candidates === undefined ? null : JSON.stringify(assignment.candidates),
          assignment.reason ?? null,
        )
      }
      if (previous !== null) {
        for (const sessionId of Object.keys(previousTags)) {
          if (!(sessionId in tags)) removeTag.run(sessionId)
        }
      }
      this.replaceOrdered('custom_tags', state.customTags, previous?.customTags)
      this.replaceOrdered('saved_views', state.views, previous?.views)
      this.db.exec('COMMIT')
      this.last = state
    } catch (error) {
      try {
        this.db.exec('ROLLBACK')
      } catch {
        /* ignore */
      }
      throw error
    }
  }

  private replaceOrdered(
    table: 'custom_tags' | 'saved_views',
    items: readonly unknown[],
    previous: readonly unknown[] | undefined,
  ): void {
    if (previous !== undefined && JSON.stringify(previous) === JSON.stringify(items)) return
    this.db.exec(`DELETE FROM ${table}`)
    const upsert =
      table === 'custom_tags'
        ? this.db.prepare(
            'INSERT INTO custom_tags (id, label, short, color, position) VALUES (?, ?, ?, ?, ?)',
          )
        : this.db.prepare(
            'INSERT INTO saved_views (id, name, filters_json, created_at, position) VALUES (?, ?, ?, ?, ?)',
          )
    items.forEach((item, index) => {
      const row = item as Record<string, unknown>
      if (table === 'custom_tags') {
        upsert.run(row.id, row.label, row.short, row.color, index)
      } else {
        upsert.run(row.id, row.name, JSON.stringify(row.filters), row.createdAt, index)
      }
    })
  }

  close(): void {
    this.db.close()
  }
}

/**
 * 官方宿主带 node:sqlite 时使用插件私有 SQLite 库；旧宿主/加载失败退回 JSON。
 * 两种后端都只写 `$DSH_HOME/plugins/dsh-session-navigation/`，不碰官方会话目录。
 */
export async function openStateStore(
  directory: string,
  fallback?: (error: unknown) => void,
): Promise<StateStore> {
  const legacyPath = join(directory, 'state.json')
  try {
    return await SqliteStateStore.open(join(directory, 'navigation.db'), legacyPath)
  } catch (error) {
    fallback?.(error)
    return new JsonStateStore(legacyPath)
  }
}

/** SQLite 已打开但读取失败时的显式兜底；不会删除或覆盖已有数据库。 */
export function openJsonStateStore(directory: string): StateStore {
  return new JsonStateStore(join(directory, 'state.json'))
}
