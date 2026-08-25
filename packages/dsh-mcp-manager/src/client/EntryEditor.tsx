import { useRef, useState } from 'react'
import type { McpServerEntry } from '../model.js'
import styles from './mcp-editor.module.css'

// 与 ../model.ts 的 SERVER_NAME_PATTERN 保持一致的本地副本：client 模块表
// （dsh-client-modules）不提供 @deepseek-ai/schemastery，不能运行时引入 model.ts
// （其顶层 z.object 副作用会带入 schemastery）。此处仅做输入校验，纯字符串正则。
const SERVER_NAME_PATTERN = /^[A-Za-z0-9_-]{1,32}$/

export interface TestOutcome {
  ok: boolean
  tools?: string[]
  error?: string
}

export interface EntryEditorProps {
  /** 编辑条目；null 表示新增模式（id 自动建议 mcp- 前缀，可改） */
  entry: McpServerEntry | null
  /** 全部现有条目 id（冲突检测，排除自身） */
  existingIds: string[]
  /** 全部现有条目 serverName（冲突检测，排除自身） */
  existingServerNames: string[]
  t: (key: string, params?: Record<string, string>) => string
  busy: boolean
  /** 工具列表分隔符（zh 顿号 / en 逗号）；缺省按 zh */
  locale?: 'zh' | 'en'
  /** 只读模式（详情查看）：字段全部禁用，无保存/测试/增删行，底部仅「关闭」 */
  readOnly?: boolean
  onSave(entry: McpServerEntry): void
  onCancel(): void
  /** 弹窗内「测试连接」：以当前表单值发起连接测试（保存前验证配置） */
  onTest?(entry: McpServerEntry): Promise<TestOutcome>
}

interface KvRow {
  key: string
  value: string
}

interface EditorForm {
  id: string
  serverName: string
  transport: 'stdio' | 'streamable-http'
  command: string
  argsText: string
  envRows: KvRow[]
  cwd: string
  url: string
  headersRows: KvRow[]
  toolCallTimeoutMs: string
  failOnStartupError: boolean
  reconnectEnabled: boolean
  reconnectInitialDelayMs: string
  reconnectMaxDelayMs: string
  reconnectMaxAttempts: string
}

const URL_PATTERN = /^https?:\/\//

function initialForm(entry: McpServerEntry | null): EditorForm {
  if (entry === null) {
    return {
      id: '',
      serverName: '',
      transport: 'stdio',
      command: '',
      argsText: '',
      envRows: [{ key: '', value: '' }],
      cwd: '',
      url: '',
      headersRows: [{ key: '', value: '' }],
      toolCallTimeoutMs: '60000',
      failOnStartupError: false,
      reconnectEnabled: true,
      reconnectInitialDelayMs: '500',
      reconnectMaxDelayMs: '30000',
      reconnectMaxAttempts: '10',
    }
  }
  // 外部条目可能来自全局配置解析，env/headers 等字段可能缺省；防御式读取
  const envRows = Object.entries(entry.env ?? {}).map(([key, value]) => ({ key, value }))
  const headersRows = Object.entries(entry.headers ?? {}).map(([key, value]) => ({ key, value }))
  return {
    id: entry.id,
    serverName: entry.serverName,
    transport: entry.transport,
    command: entry.command ?? '',
    argsText: entry.args.join('\n'),
    // 空对象也保留一行空行，便于直接输入
    envRows: envRows.length > 0 ? envRows : [{ key: '', value: '' }],
    cwd: entry.cwd,
    url: entry.url ?? '',
    headersRows: headersRows.length > 0 ? headersRows : [{ key: '', value: '' }],
    toolCallTimeoutMs: String(entry.toolCallTimeoutMs),
    failOnStartupError: entry.failOnStartupError,
    reconnectEnabled: entry.reconnect.enabled,
    reconnectInitialDelayMs: String(entry.reconnect.initialDelayMs),
    reconnectMaxDelayMs: String(entry.reconnect.maxDelayMs),
    reconnectMaxAttempts: String(entry.reconnect.maxAttempts),
  }
}

/**
 * 编辑表单（弹窗内容）：transport 联动字段组、env/headers 键值行（值默认掩码）、
 * 保存时校验（serverName 正则 / id·serverName 冲突 / stdio command / http url），
 * 高级区（details 折叠）承载超时与重连配置；底部操作条含「测试连接」（可选）。
 */
export function EntryEditor({
  entry,
  existingIds,
  existingServerNames,
  t,
  busy,
  locale = 'zh',
  readOnly = false,
  onSave,
  onCancel,
  onTest,
}: EntryEditorProps): JSX.Element {
  const [form, setForm] = useState<EditorForm>(() => initialForm(entry))
  const [masked, setMasked] = useState(true)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [testing, setTesting] = useState(false)
  const [testOutcome, setTestOutcome] = useState<TestOutcome | undefined>(undefined)
  const localeSeparator = locale === 'en' ? ', ' : '、'
  // 新增模式 id 建议：用户手改过 id 后不再自动覆盖
  const idEditedRef = useRef(false)
  // 只读（详情查看）时所有输入一律禁用
  const locked = readOnly || busy

  const update = (patch: Partial<EditorForm>): void => {
    setForm((f) => ({ ...f, ...patch }))
  }

  /** id/serverName 实时校验：正则 + 冲突（排除自身） */
  const validateName = (field: 'id' | 'serverName', value: string): void => {
    setErrors((prev) => {
      const next = { ...prev }
      if (field === 'serverName' && !SERVER_NAME_PATTERN.test(value)) {
        next.serverName = t('form.serverNameInvalid')
        return next
      }
      if (
        field === 'serverName' &&
        existingServerNames.includes(value) &&
        value !== entry?.serverName
      ) {
        next.serverName = t('form.conflict', { field: t('form.serverName'), value })
        return next
      }
      if (field === 'id' && existingIds.includes(value) && value !== entry?.id) {
        next.id = t('form.conflict', { field: t('form.id'), value })
        return next
      }
      delete next[field]
      return next
    })
  }

  const onServerNameChange = (value: string): void => {
    setForm((f) => ({
      ...f,
      serverName: value,
      id: entry === null && !idEditedRef.current ? 'mcp-' + value : f.id,
    }))
    validateName('serverName', value)
  }

  const onIdChange = (value: string): void => {
    idEditedRef.current = true
    setForm((f) => ({ ...f, id: value }))
    validateName('id', value)
  }

  const updateRow = (rows: KvRow[], index: number, patch: Partial<KvRow>): KvRow[] =>
    rows.map((row, i) => (i === index ? { ...row, ...patch } : row))

  /** 保存时全量校验，返回错误表（空表表示通过） */
  const validate = (): Record<string, string> => {
    const next: Record<string, string> = {}
    if (!SERVER_NAME_PATTERN.test(form.serverName)) {
      next.serverName = t('form.serverNameInvalid')
    } else if (
      existingServerNames.includes(form.serverName) &&
      form.serverName !== entry?.serverName
    ) {
      next.serverName = t('form.conflict', {
        field: t('form.serverName'),
        value: form.serverName,
      })
    }
    if (form.id.trim() === '') {
      next.id = t('form.idRequired')
    } else if (existingIds.includes(form.id) && form.id !== entry?.id) {
      next.id = t('form.conflict', { field: t('form.id'), value: form.id })
    }
    if (form.transport === 'stdio' && form.command.trim() === '') {
      next.command = t('form.commandRequired')
    }
    if (form.transport === 'streamable-http') {
      const url = form.url.trim()
      if (url === '') next.url = t('form.urlRequired')
      else if (!URL_PATTERN.test(url)) next.url = t('form.urlInvalid')
    }
    return next
  }

  const buildEntry = (): McpServerEntry => {
    const args = form.argsText
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '')
    const collect = (rows: KvRow[]): Record<string, string> => {
      const out: Record<string, string> = {}
      for (const row of rows) {
        const key = row.key.trim()
        if (key !== '') out[key] = row.value
      }
      return out
    }
    return {
      id: form.id,
      serverName: form.serverName,
      transport: form.transport,
      command: form.transport === 'stdio' ? form.command : undefined,
      args,
      env: collect(form.envRows),
      cwd: form.cwd,
      url: form.transport === 'streamable-http' ? form.url : undefined,
      headers: collect(form.headersRows),
      toolCallTimeoutMs: Number(form.toolCallTimeoutMs),
      failOnStartupError: form.failOnStartupError,
      reconnect: {
        enabled: form.reconnectEnabled,
        initialDelayMs: Number(form.reconnectInitialDelayMs),
        maxDelayMs: Number(form.reconnectMaxDelayMs),
        maxAttempts: Number(form.reconnectMaxAttempts),
      },
      disabled: entry?.disabled ?? false,
    }
  }

  const handleSave = (): void => {
    const nextErrors = validate()
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length > 0) return
    onSave(buildEntry())
  }

  /** 弹窗内测试：先过表单校验，再以当前值发起连接测试 */
  const handleTest = async (): Promise<void> => {
    if (onTest === undefined) return
    const nextErrors = validate()
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length > 0) return
    setTesting(true)
    setTestOutcome(undefined)
    try {
      setTestOutcome(await onTest(buildEntry()))
    } catch (err) {
      setTestOutcome({ ok: false, error: err instanceof Error ? err.message : String(err) })
    } finally {
      setTesting(false)
    }
  }

  const inputClass = (invalid: boolean): string =>
    invalid ? styles.input + ' ' + styles.inputInvalid : styles.input

  const kvRow = (rows: KvRow[], onChange: (rows: KvRow[]) => void) =>
    rows.map((row, i) => (
      <div className={styles.kvRow} key={i}>
        <input
          className={styles.input + ' ' + styles.kvKey}
          value={row.key}
          placeholder={t('form.envKey')}
          onChange={(e) => onChange(updateRow(rows, i, { key: e.target.value }))}
          disabled={locked}
        />
        <input
          className={styles.input + ' ' + styles.kvValue}
          type={masked ? 'password' : 'text'}
          value={row.value}
          placeholder={t('form.envValue')}
          onChange={(e) => onChange(updateRow(rows, i, { value: e.target.value }))}
          disabled={locked}
        />
        {/* 掩码切换编辑/查看均保留且可用（查看场景需要主动查看敏感值）；删除行仅编辑模式 */}
        <button
          type="button"
          className={styles.maskToggle}
          onClick={() => setMasked(!masked)}
          disabled={busy}
        >
          {masked ? t('form.show') : t('form.hide')}
        </button>
        {!readOnly && (
          <button
            type="button"
            className={styles.removeRow}
            aria-label={t('form.removeRow')}
            onClick={() => onChange(rows.filter((_, j) => j !== i))}
            disabled={locked}
          >
            ×
          </button>
        )}
      </div>
    ))

  return (
    <div className={styles.editor}>
      <div className={styles.field}>
        <span className={styles.label}>{t('form.id')}</span>
        <input
          id="dmm-id"
          className={inputClass(errors.id !== undefined)}
          value={form.id}
          placeholder={entry === null ? 'mcp-' : undefined}
          onChange={(e) => onIdChange(e.target.value)}
          disabled={locked}
        />
        {errors.id !== undefined && <p className={styles.invalid}>{errors.id}</p>}
      </div>
      <div className={styles.field}>
        <span className={styles.label}>{t('form.serverName')}</span>
        <input
          id="dmm-serverName"
          className={inputClass(errors.serverName !== undefined)}
          value={form.serverName}
          onChange={(e) => onServerNameChange(e.target.value)}
          disabled={locked}
        />
        {errors.serverName !== undefined && <p className={styles.invalid}>{errors.serverName}</p>}
      </div>
      <div className={styles.field}>
        <span className={styles.label}>{t('form.transport')}</span>
        <div className={styles.transportRow}>
          <label className={styles.transportLabel}>
            <input
              type="radio"
              name="dmm-transport"
              value="stdio"
              checked={form.transport === 'stdio'}
              onChange={() => update({ transport: 'stdio' })}
              disabled={locked}
            />
            {t('form.transportStdio')}
          </label>
          <label className={styles.transportLabel}>
            <input
              type="radio"
              name="dmm-transport"
              value="streamable-http"
              checked={form.transport === 'streamable-http'}
              onChange={() => update({ transport: 'streamable-http' })}
              disabled={locked}
            />
            {t('form.transportHttp')}
          </label>
        </div>
      </div>
      {form.transport === 'stdio' && (
        <>
          <div className={styles.field}>
            <span className={styles.label}>{t('form.command')}</span>
            <input
              id="dmm-command"
              className={inputClass(errors.command !== undefined)}
              value={form.command}
              onChange={(e) => update({ command: e.target.value })}
              disabled={locked}
            />
            {errors.command !== undefined && <p className={styles.invalid}>{errors.command}</p>}
          </div>
          <div className={styles.field}>
            <span className={styles.label}>{t('form.args')}</span>
            <textarea
              className={styles.textarea}
              value={form.argsText}
              onChange={(e) => update({ argsText: e.target.value })}
              disabled={locked}
            />
          </div>
          <div className={styles.field}>
            <span className={styles.label}>{t('form.env')}</span>
            {kvRow(form.envRows, (rows) => update({ envRows: rows }))}
            {!readOnly && (
              <button
                type="button"
                className={styles.addRow}
                onClick={() => update({ envRows: [...form.envRows, { key: '', value: '' }] })}
                disabled={locked}
              >
                {t('form.addRow')}
              </button>
            )}
          </div>
          <div className={styles.field}>
            <span className={styles.label}>{t('form.cwd')}</span>
            <input
              className={styles.input}
              value={form.cwd}
              onChange={(e) => update({ cwd: e.target.value })}
              disabled={locked}
            />
          </div>
        </>
      )}
      {form.transport === 'streamable-http' && (
        <>
          <div className={styles.field}>
            <span className={styles.label}>{t('form.url')}</span>
            <input
              id="dmm-url"
              className={inputClass(errors.url !== undefined)}
              value={form.url}
              onChange={(e) => update({ url: e.target.value })}
              disabled={locked}
            />
            {errors.url !== undefined && <p className={styles.invalid}>{errors.url}</p>}
          </div>
          <div className={styles.field}>
            <span className={styles.label}>{t('form.headers')}</span>
            {kvRow(form.headersRows, (rows) => update({ headersRows: rows }))}
            {!readOnly && (
              <button
                type="button"
                className={styles.addRow}
                onClick={() =>
                  update({ headersRows: [...form.headersRows, { key: '', value: '' }] })
                }
                disabled={locked}
              >
                {t('form.addRow')}
              </button>
            )}
          </div>
        </>
      )}
      <details className={styles.advanced}>
        <summary className={styles.advancedSummary}>{t('form.advanced')}</summary>
        <div className={styles.field}>
          <span className={styles.label}>{t('form.toolCallTimeoutMs')}</span>
          <input
            className={styles.input}
            value={form.toolCallTimeoutMs}
            onChange={(e) => update({ toolCallTimeoutMs: e.target.value })}
            disabled={locked}
          />
        </div>
        <label className={styles.checkRow}>
          <input
            type="checkbox"
            checked={form.failOnStartupError}
            onChange={(e) => update({ failOnStartupError: e.target.checked })}
            disabled={locked}
          />
          {t('form.failOnStartupError')}
        </label>
        <label className={styles.checkRow}>
          <input
            type="checkbox"
            checked={form.reconnectEnabled}
            onChange={(e) => update({ reconnectEnabled: e.target.checked })}
            disabled={locked}
          />
          {t('form.reconnectEnabled')}
        </label>
        <div className={styles.field}>
          <span className={styles.label}>{t('form.reconnectInitialDelayMs')}</span>
          <input
            className={styles.input}
            value={form.reconnectInitialDelayMs}
            onChange={(e) => update({ reconnectInitialDelayMs: e.target.value })}
            disabled={locked}
          />
        </div>
        <div className={styles.field}>
          <span className={styles.label}>{t('form.reconnectMaxDelayMs')}</span>
          <input
            className={styles.input}
            value={form.reconnectMaxDelayMs}
            onChange={(e) => update({ reconnectMaxDelayMs: e.target.value })}
            disabled={locked}
          />
        </div>
        <div className={styles.field}>
          <span className={styles.label}>{t('form.reconnectMaxAttempts')}</span>
          <input
            className={styles.input}
            value={form.reconnectMaxAttempts}
            onChange={(e) => update({ reconnectMaxAttempts: e.target.value })}
            disabled={locked}
          />
        </div>
      </details>
      <div className={styles.dialogFoot}>
        {readOnly ? (
          <button type="button" className={styles.save} onClick={onCancel}>
            {t('modal.close')}
          </button>
        ) : (
          <>
            {testOutcome !== undefined &&
              (testOutcome.ok ? (
                <p className={styles.testResult + ' ' + styles.testOk}>
                  {t('card.testOk', { n: String(testOutcome.tools?.length ?? 0) })}
                  {testOutcome.tools !== undefined && testOutcome.tools.length > 0 && (
                    <span className={styles.tools}> {testOutcome.tools.join(localeSeparator)}</span>
                  )}
                </p>
              ) : (
                <p className={styles.testResult + ' ' + styles.testFail}>
                  {t('card.testFail', { message: testOutcome.error ?? '' })}
                </p>
              ))}
            {onTest !== undefined && (
              <button
                type="button"
                className={styles.testBtn}
                onClick={() => void handleTest()}
                disabled={locked || testing}
              >
                {testing ? t('card.testing') : t('editor.test')}
              </button>
            )}
            <button
              type="button"
              className={styles.discard}
              onClick={onCancel}
              disabled={locked || testing}
            >
              {t('editor.discard')}
            </button>
            <button
              type="button"
              className={styles.save}
              onClick={handleSave}
              disabled={locked || testing}
            >
              {busy ? t('editor.saving') : t('editor.save')}
            </button>
          </>
        )}
      </div>
    </div>
  )
}
