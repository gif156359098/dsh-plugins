import type { BackendConfig, BackendKind, QuotaPeriod } from '../types.js'
import { BACKEND_TEMPLATES, defaultBackends, normalizeBackends } from '../shared.js'

export const DEFAULT_BACKEND_TIMEOUT_MS = 15000
export const DEFAULT_TOTAL_TIMEOUT_MS = 45000
export const DEFAULT_COOLDOWN_MS = 60000
export const BACKEND_TIMEOUT_RANGE = { min: 1000, max: 120000 } as const
export const TOTAL_TIMEOUT_RANGE = { min: 1000, max: 300000 } as const
export const COOLDOWN_RANGE = { min: 1000, max: 3600000 } as const

export type FormStatus = '' | 'saving' | 'saved' | 'error'
export type GlobalNumberField = 'backendTimeoutMs' | 'totalTimeoutMs' | 'cooldownMs'

export type SettingsJsonValue =
  string | number | boolean | null | SettingsJsonValue[] | { [key: string]: SettingsJsonValue }

export type SettingsPathOp =
  { op: 'set'; path: string[]; value: SettingsJsonValue } | { op: 'unset'; path: string[] }

export interface SettingsScopeLike {
  getSnapshot(): {
    status: string
    value?: unknown
    user?: unknown
    base?: unknown
    writable: boolean
    revision?: number
  }
  subscribe(listener: () => void): () => void
  mutate(ops: readonly SettingsPathOp[], expectedRevision?: number): Promise<boolean>
}

export interface RowInvalid {
  quotaLimit: boolean
  searchCost: boolean
  fetchCost: boolean
}

export interface BackendRowSnapshot {
  index: number
  id: string
  kind: BackendKind
  label: string
  enabled: boolean
  priorityText: string
  search: boolean
  fetch: boolean
  quotaPeriod: QuotaPeriod
  quotaLimitText: string
  searchCostText: string
  fetchCostText: string
  apiKeyDraft: string
  clearKey: boolean
  invalid: RowInvalid
}

export interface NewBackendSnapshot {
  key: string
  kind: BackendKind
  label: string
  enabled: boolean
  priorityText: string
  search: boolean
  fetch: boolean
  quotaPeriod: QuotaPeriod
  quotaLimitText: string
  searchCostText: string
  fetchCostText: string
  apiKeyDraft: string
  invalid: RowInvalid
}

export type BackendOrderItem = { source: 'row'; index: number } | { source: 'added'; key: string }

export interface FormSnapshot {
  ready: boolean
  writable: boolean
  status: FormStatus
  enabled: boolean
  enabledOverridden: boolean
  backendTimeoutText: string
  backendTimeoutOverridden: boolean
  backendTimeoutInvalid: boolean
  totalTimeoutText: string
  totalTimeoutOverridden: boolean
  totalTimeoutInvalid: boolean
  cooldownText: string
  cooldownOverridden: boolean
  cooldownInvalid: boolean
  rows: BackendRowSnapshot[]
  added: NewBackendSnapshot[]
  /** Effective priority order across committed and newly added rows (lower priority first). */
  order: BackendOrderItem[]
  dirty: boolean
  invalid: boolean
  savedCount: number
}

export interface RowEdit {
  label: string
  enabled: boolean
  priorityText: string
  search: boolean
  fetch: boolean
  quotaPeriod: QuotaPeriod
  quotaLimitText: string
  searchCostText: string
  fetchCostText: string
  apiKeyDraft: string
  clearKey: boolean
}

export type NewBackendPatch = Partial<Omit<NewBackendSnapshot, 'key' | 'kind' | 'invalid'>>

export interface WebSearchFormModel {
  getSnapshot(): FormSnapshot
  subscribe(listener: () => void): () => void
  setEnabled(value: boolean): void
  resetEnabled(): void
  setGlobalNumber(field: GlobalNumberField, text: string): void
  resetGlobalNumber(field: GlobalNumberField): void
  updateRow(index: number, patch: Partial<RowEdit>): void
  removeRow(index: number): void
  /** Move one rendered item to another position and rewrite priorities (10, 20, 30, ...). */
  reorder(from: number, to: number): void
  addRow(kind: BackendKind): string
  updateAdded(key: string, patch: NewBackendPatch): void
  removeAdded(key: string): void
  save(): Promise<void>
  discard(): void
}

type Staged<T> = { kind: 'set'; value: T } | { kind: 'clear' }

interface NewRowState {
  key: string
  kind: BackendKind
  label: string
  enabled: boolean
  priorityText: string
  search: boolean
  fetch: boolean
  quotaPeriod: QuotaPeriod
  quotaLimitText: string
  searchCostText: string
  fetchCostText: string
  apiKeyDraft: string
}

function objectOf(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function parseNonNegative(text: string): number | null {
  const trimmed = text.trim()
  if (trimmed === '') return null
  if (!/^(\d+(\.\d+)?|\.\d+)$/.test(trimmed)) return null
  const value = Number(trimmed)
  return Number.isFinite(value) && value >= 0 ? value : null
}

function parseInteger(text: string): number | null {
  const trimmed = text.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const value = Number(trimmed)
  return Number.isSafeInteger(value) ? value : null
}

function parsePriority(text: string): number | null {
  const value = parseInteger(text)
  return value !== null && value <= 9999 ? value : null
}

function parseRange(text: string, range: { min: number; max: number }): number | null {
  const value = parseInteger(text)
  return value !== null && value >= range.min && value <= range.max ? value : null
}

function invalidOf(fields: {
  quotaLimitText: string
  searchCostText: string
  fetchCostText: string
}): RowInvalid {
  return {
    quotaLimit: parseNonNegative(fields.quotaLimitText) === null,
    searchCost: parseNonNegative(fields.searchCostText) === null,
    fetchCost: parseNonNegative(fields.fetchCostText) === null,
  }
}

function hasInvalid(invalid: RowInvalid): boolean {
  return invalid.quotaLimit || invalid.searchCost || invalid.fetchCost
}

function priorityOf(text: string): number {
  return parsePriority(text) ?? 100
}

function nextPriority(
  rows: readonly BackendConfig[],
  rowEdits: ReadonlyMap<number, Partial<RowEdit>>,
  removedRows: ReadonlySet<number>,
  added: readonly NewRowState[],
): number {
  let max = 0
  rows.forEach((row, index) => {
    if (removedRows.has(index)) return
    const parsed = priorityOf(rowEdits.get(index)?.priorityText ?? String(row.priority))
    max = Math.max(max, parsed)
  })
  for (const row of added) max = Math.max(max, priorityOf(row.priorityText))
  return max > 0 ? max + 10 : 100
}

function nextId(
  kind: BackendKind,
  rows: readonly BackendConfig[],
  added: readonly NewRowState[],
): string {
  const used = new Set<string>([...rows.map((r) => r.id), ...added.map((r) => r.key)])
  let n = 1
  while (used.has(`${kind}-${String(n)}`)) n += 1
  return `${kind}-${String(n)}`
}

export function createWebSearchModel(scope: SettingsScopeLike): WebSearchFormModel {
  const listeners = new Set<() => void>()
  let offScope: (() => void) | undefined
  let stagedEnabled: Staged<boolean> | null = null
  const stagedNumbers: Partial<Record<GlobalNumberField, Staged<string>>> = {}
  const rowEdits = new Map<number, Partial<RowEdit>>()
  const removedRows = new Set<number>()
  let added: NewRowState[] = []
  let status: FormStatus = ''
  let savedCount = 0

  const committedBackends = (value: Record<string, unknown>): BackendConfig[] => {
    return Array.isArray(value.backends) ? normalizeBackends(value.backends) : defaultBackends()
  }

  const effectiveRow = (
    orig: BackendConfig,
    edit: Partial<RowEdit> | undefined,
  ): BackendRowSnapshot => {
    const priorityText = edit?.priorityText ?? String(orig.priority)
    const quotaLimitText = edit?.quotaLimitText ?? String(orig.quotaLimit)
    const searchCostText = edit?.searchCostText ?? String(orig.searchCost)
    const fetchCostText = edit?.fetchCostText ?? String(orig.fetchCost)
    return {
      index: -1,
      id: orig.id,
      kind: orig.kind,
      label: edit?.label ?? orig.label,
      enabled: edit?.enabled ?? orig.enabled,
      priorityText,
      search: edit?.search ?? orig.search,
      fetch: edit?.fetch ?? orig.fetch,
      quotaPeriod: edit?.quotaPeriod ?? orig.quotaPeriod,
      quotaLimitText,
      searchCostText,
      fetchCostText,
      apiKeyDraft: edit?.apiKeyDraft ?? '',
      clearKey: edit?.clearKey ?? false,
      invalid: invalidOf({ quotaLimitText, searchCostText, fetchCostText }),
    }
  }

  const effectiveAdded = (row: NewRowState): NewBackendSnapshot => ({
    ...row,
    invalid: invalidOf(row),
  })

  const buildPlan = (
    s: ReturnType<SettingsScopeLike['getSnapshot']>,
  ): { ops: SettingsPathOp[]; invalid: boolean } => {
    const value = objectOf(s.value)
    const user = objectOf(s.user)
    const ops: SettingsPathOp[] = []
    let invalid = false

    const committedEnabled = typeof value.enabled === 'boolean' ? value.enabled : true
    if (stagedEnabled !== null) {
      if (stagedEnabled.kind === 'clear') {
        if (Object.hasOwn(user, 'enabled')) ops.push({ op: 'unset', path: ['enabled'] })
      } else if (stagedEnabled.value !== committedEnabled) {
        ops.push({ op: 'set', path: ['enabled'], value: stagedEnabled.value })
      }
    }

    const numberFields: readonly {
      field: GlobalNumberField
      fallback: number
      range: { min: number; max: number }
    }[] = [
      {
        field: 'backendTimeoutMs',
        fallback: DEFAULT_BACKEND_TIMEOUT_MS,
        range: BACKEND_TIMEOUT_RANGE,
      },
      { field: 'totalTimeoutMs', fallback: DEFAULT_TOTAL_TIMEOUT_MS, range: TOTAL_TIMEOUT_RANGE },
      { field: 'cooldownMs', fallback: DEFAULT_COOLDOWN_MS, range: COOLDOWN_RANGE },
    ]
    for (const { field, fallback, range } of numberFields) {
      const staged = stagedNumbers[field]
      if (staged === undefined) continue
      if (staged.kind === 'clear') {
        if (Object.hasOwn(user, field)) ops.push({ op: 'unset', path: [field] })
        continue
      }
      const committed = typeof value[field] === 'number' ? (value[field] as number) : fallback
      if (staged.value.trim() === String(committed)) continue
      const parsed = parseRange(staged.value, range)
      if (parsed === null) {
        invalid = true
        continue
      }
      if (parsed !== committed) ops.push({ op: 'set', path: [field], value: parsed })
    }

    const committedRows = committedBackends(value)
    for (let i = 0; i < committedRows.length; i += 1) {
      if (removedRows.has(i)) continue
      const orig = committedRows[i]
      const edit = rowEdits.get(i)
      if (edit === undefined) continue
      const row = effectiveRow(orig, edit)
      if (hasInvalid(row.invalid)) {
        invalid = true
        continue
      }
      const label = row.label.trim()
      if (label !== '' && label !== orig.label) {
        ops.push({ op: 'set', path: ['backends', String(i), 'label'], value: label })
      }
      if (row.enabled !== orig.enabled) {
        ops.push({ op: 'set', path: ['backends', String(i), 'enabled'], value: row.enabled })
      }
      if (row.search !== orig.search) {
        ops.push({ op: 'set', path: ['backends', String(i), 'search'], value: row.search })
      }
      if (row.fetch !== orig.fetch) {
        ops.push({ op: 'set', path: ['backends', String(i), 'fetch'], value: row.fetch })
      }
      if (row.quotaPeriod !== orig.quotaPeriod) {
        ops.push({
          op: 'set',
          path: ['backends', String(i), 'quotaPeriod'],
          value: row.quotaPeriod,
        })
      }
      const priority = parsePriority(row.priorityText)
      if (priority !== null && priority !== orig.priority) {
        ops.push({ op: 'set', path: ['backends', String(i), 'priority'], value: priority })
      }
      const quotaLimit = parseNonNegative(row.quotaLimitText)
      if (quotaLimit !== null && quotaLimit !== orig.quotaLimit) {
        ops.push({ op: 'set', path: ['backends', String(i), 'quotaLimit'], value: quotaLimit })
      }
      const searchCost = parseNonNegative(row.searchCostText)
      if (searchCost !== null && searchCost !== orig.searchCost) {
        ops.push({ op: 'set', path: ['backends', String(i), 'searchCost'], value: searchCost })
      }
      const fetchCost = parseNonNegative(row.fetchCostText)
      if (fetchCost !== null && fetchCost !== orig.fetchCost) {
        ops.push({ op: 'set', path: ['backends', String(i), 'fetchCost'], value: fetchCost })
      }
      if (row.clearKey) {
        ops.push({ op: 'unset', path: ['backends', String(i), 'apiKey'] })
      } else {
        const key = row.apiKeyDraft.trim()
        if (key !== '') ops.push({ op: 'set', path: ['backends', String(i), 'apiKey'], value: key })
      }
    }

    const removed = [...removedRows].sort((a, b) => b - a)
    for (const index of removed) ops.push({ op: 'unset', path: ['backends', String(index)] })

    const baseIndex = committedRows.length - removedRows.size
    added.forEach((raw, offset) => {
      const row = effectiveAdded(raw)
      if (hasInvalid(row.invalid)) {
        invalid = true
        return
      }
      const priority = parsePriority(row.priorityText) ?? 100
      const quotaLimit = parseNonNegative(row.quotaLimitText) ?? 0
      const searchCost = parseNonNegative(row.searchCostText) ?? 1
      const fetchCost = parseNonNegative(row.fetchCostText) ?? 1
      const valueObj: Record<string, SettingsJsonValue> = {
        id: row.key,
        kind: row.kind,
        label: row.label.trim() === '' ? BACKEND_TEMPLATES[row.kind].label : row.label.trim(),
        enabled: row.enabled,
        priority,
        search: row.search,
        fetch: row.fetch,
        quotaPeriod: row.quotaPeriod,
        quotaLimit,
        searchCost,
        fetchCost,
      }
      const key = row.apiKeyDraft.trim()
      if (key !== '') valueObj.apiKey = key
      ops.push({ op: 'set', path: ['backends', String(baseIndex + offset)], value: valueObj })
    })

    return { ops, invalid }
  }

  const compute = (): FormSnapshot => {
    const s = scope.getSnapshot()
    const ready = s.status === 'ready'
    const value = objectOf(s.value)
    const user = objectOf(s.user)
    const committedEnabled = typeof value.enabled === 'boolean' ? value.enabled : true
    const committedRows = committedBackends(value)

    const enabled =
      stagedEnabled === null
        ? committedEnabled
        : stagedEnabled.kind === 'set'
          ? stagedEnabled.value
          : committedEnabled

    const numberState = (
      field: GlobalNumberField,
      fallback: number,
      range: { min: number; max: number },
    ): { text: string; overridden: boolean; invalid: boolean } => {
      const committed = typeof value[field] === 'number' ? (value[field] as number) : fallback
      const staged = stagedNumbers[field]
      if (staged === undefined) {
        return { text: String(committed), overridden: Object.hasOwn(user, field), invalid: false }
      }
      if (staged.kind === 'clear') {
        return { text: String(committed), overridden: Object.hasOwn(user, field), invalid: false }
      }
      return {
        text: staged.value,
        overridden: Object.hasOwn(user, field),
        invalid: parseRange(staged.value, range) === null,
      }
    }

    const backendTimeout = numberState(
      'backendTimeoutMs',
      DEFAULT_BACKEND_TIMEOUT_MS,
      BACKEND_TIMEOUT_RANGE,
    )
    const totalTimeout = numberState(
      'totalTimeoutMs',
      DEFAULT_TOTAL_TIMEOUT_MS,
      TOTAL_TIMEOUT_RANGE,
    )
    const cooldown = numberState('cooldownMs', DEFAULT_COOLDOWN_MS, COOLDOWN_RANGE)

    const rows: BackendRowSnapshot[] = []
    committedRows.forEach((orig, index) => {
      if (removedRows.has(index)) return
      rows.push({ ...effectiveRow(orig, rowEdits.get(index)), index })
    })
    const addedSnapshots = added.map(effectiveAdded)
    const orderEntries: Array<{ item: BackendOrderItem; priority: number; tie: number }> = []
    rows.forEach((row, position) => {
      orderEntries.push({
        item: { source: 'row', index: row.index },
        priority: priorityOf(row.priorityText),
        tie: position,
      })
    })
    addedSnapshots.forEach((row, position) => {
      orderEntries.push({
        item: { source: 'added', key: row.key },
        priority: priorityOf(row.priorityText),
        tie: rows.length + position,
      })
    })
    orderEntries.sort((a, b) => a.priority - b.priority || a.tie - b.tie)
    const order = orderEntries.map((entry) => entry.item)
    const plan = buildPlan(s)
    const invalid =
      plan.invalid ||
      backendTimeout.invalid ||
      totalTimeout.invalid ||
      cooldown.invalid ||
      rows.some((row) => hasInvalid(row.invalid)) ||
      addedSnapshots.some((row) => hasInvalid(row.invalid))

    return {
      ready,
      writable: s.writable,
      status,
      enabled,
      enabledOverridden: Object.hasOwn(user, 'enabled'),
      backendTimeoutText: backendTimeout.text,
      backendTimeoutOverridden: backendTimeout.overridden,
      backendTimeoutInvalid: backendTimeout.invalid,
      totalTimeoutText: totalTimeout.text,
      totalTimeoutOverridden: totalTimeout.overridden,
      totalTimeoutInvalid: totalTimeout.invalid,
      cooldownText: cooldown.text,
      cooldownOverridden: cooldown.overridden,
      cooldownInvalid: cooldown.invalid,
      rows,
      added: addedSnapshots,
      order,
      dirty: plan.ops.length > 0 || invalid,
      invalid,
      savedCount,
    }
  }

  let snapshot: FormSnapshot = compute()
  const notify = (): void => {
    snapshot = compute()
    for (const listener of listeners) listener()
  }

  const editRow = (index: number, patch: Partial<RowEdit>): void => {
    if (removedRows.has(index)) return
    const current = rowEdits.get(index) ?? {}
    rowEdits.set(index, { ...current, ...patch })
    status = ''
    notify()
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      if (offScope === undefined) offScope = scope.subscribe(notify)
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0 && offScope !== undefined) {
          offScope()
          offScope = undefined
        }
      }
    },
    setEnabled(value) {
      stagedEnabled = { kind: 'set', value }
      status = ''
      notify()
    },
    resetEnabled() {
      stagedEnabled = { kind: 'clear' }
      status = ''
      notify()
    },
    setGlobalNumber(field, text) {
      stagedNumbers[field] = { kind: 'set', value: text }
      status = ''
      notify()
    },
    resetGlobalNumber(field) {
      stagedNumbers[field] = { kind: 'clear' }
      status = ''
      notify()
    },
    updateRow: editRow,
    removeRow(index) {
      if (removedRows.has(index)) return
      removedRows.add(index)
      rowEdits.delete(index)
      status = ''
      notify()
    },
    reorder(from, to) {
      const current = snapshot.order.slice()
      if (from < 0 || to < 0 || from >= current.length || to >= current.length || from === to) {
        return
      }
      const [moved] = current.splice(from, 1)
      current.splice(to, 0, moved)
      current.forEach((item, position) => {
        const priorityText = String((position + 1) * 10)
        if (item.source === 'row') {
          const edit = rowEdits.get(item.index) ?? {}
          rowEdits.set(item.index, { ...edit, priorityText })
        } else {
          added = added.map((row) => (row.key === item.key ? { ...row, priorityText } : row))
        }
      })
      status = ''
      notify()
    },
    addRow(kind) {
      const s = scope.getSnapshot()
      const rows = committedBackends(objectOf(s.value))
      const t = BACKEND_TEMPLATES[kind]
      const key = nextId(kind, rows, added)
      added = [
        ...added,
        {
          key,
          kind,
          label: t.label,
          enabled: true,
          priorityText: String(nextPriority(rows, rowEdits, removedRows, added)),
          search: t.search,
          fetch: t.fetch,
          quotaPeriod: t.quotaPeriod,
          quotaLimitText: String(t.quotaLimit),
          searchCostText: String(t.searchCost),
          fetchCostText: String(t.fetchCost),
          apiKeyDraft: '',
        },
      ]
      status = ''
      notify()
      return key
    },
    updateAdded(key, patch) {
      added = added.map((row) => (row.key === key ? { ...row, ...patch } : row))
      status = ''
      notify()
    },
    removeAdded(key) {
      added = added.filter((row) => row.key !== key)
      status = ''
      notify()
    },
    async save() {
      const s = scope.getSnapshot()
      const plan = buildPlan(s)
      if (plan.invalid || plan.ops.length === 0) return
      status = 'saving'
      notify()
      try {
        const ok = await scope.mutate(plan.ops, s.revision)
        if (!ok) {
          status = 'error'
          notify()
          return
        }
        stagedEnabled = null
        for (const key of Object.keys(stagedNumbers) as GlobalNumberField[]) {
          delete stagedNumbers[key]
        }
        rowEdits.clear()
        removedRows.clear()
        added = []
        status = 'saved'
        savedCount += 1
        notify()
      } catch {
        status = 'error'
        notify()
      }
    },
    discard() {
      stagedEnabled = null
      for (const key of Object.keys(stagedNumbers) as GlobalNumberField[]) {
        delete stagedNumbers[key]
      }
      rowEdits.clear()
      removedRows.clear()
      added = []
      status = ''
      notify()
    },
  }
}
