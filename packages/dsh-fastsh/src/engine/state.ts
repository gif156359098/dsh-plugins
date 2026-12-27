import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export interface EngineVersionRecord {
  version: string
  sha256: string
  installedAt: string
  source: string
}

export interface EngineState {
  /** 当前激活的托管版本；null 表示使用内置版本（或自定义路径覆盖）。 */
  active: EngineVersionRecord | null
  /** 最近激活过的托管版本（最多保留 1 个，用于回退）。 */
  history: string[]
  /** 已安装的托管版本记录（磁盘目录存在才可用）。 */
  versions: Record<string, EngineVersionRecord>
}

export function defaultEngineState(): EngineState {
  return { active: null, history: [], versions: {} }
}

function recordOf(value: unknown, version: string): EngineVersionRecord | undefined {
  if (value === null || typeof value !== 'object') return undefined
  const raw = value as Record<string, unknown>
  if (typeof raw.sha256 !== 'string') return undefined
  return {
    version,
    sha256: raw.sha256,
    installedAt: typeof raw.installedAt === 'string' ? raw.installedAt : '',
    source: typeof raw.source === 'string' ? raw.source : '',
  }
}

/** 容忍缺失/损坏的状态文件：返回默认状态，不抛出。 */
export function normalizeEngineState(raw: unknown): EngineState {
  const state = defaultEngineState()
  if (raw === null || typeof raw !== 'object') return state
  const record = raw as Record<string, unknown>
  const versions = record.versions
  if (versions !== null && typeof versions === 'object') {
    for (const [version, value] of Object.entries(versions as Record<string, unknown>)) {
      const entry = recordOf(value, version)
      if (entry !== undefined) state.versions[version] = entry
    }
  }
  const activeRaw = record.active
  if (activeRaw !== null && typeof activeRaw === 'object') {
    const version = (activeRaw as { version?: unknown }).version
    if (typeof version === 'string') {
      const entry = recordOf(activeRaw, version)
      if (entry !== undefined) {
        state.active = entry
        state.versions[version] = entry
      }
    }
  }
  const history = record.history
  if (Array.isArray(history)) {
    state.history = history
      .filter((entry): entry is string => typeof entry === 'string')
      .filter((entry, index, list) => list.indexOf(entry) === index)
      .slice(0, 1)
  }
  return state
}

export function readEngineState(file: string): EngineState {
  if (!existsSync(file)) return defaultEngineState()
  try {
    return normalizeEngineState(JSON.parse(readFileSync(file, 'utf8')))
  } catch {
    return defaultEngineState()
  }
}

/** 原子写：先写同目录临时文件再 rename，避免半写状态。 */
export function writeEngineStateAtomic(file: string, state: EngineState): void {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', 'utf8')
  try {
    renameSync(tmp, file)
  } catch (error) {
    rmSync(tmp, { force: true })
    throw error
  }
}
