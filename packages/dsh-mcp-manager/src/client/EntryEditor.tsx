import { useRef, useState } from 'react'
import { Button, Checkbox, Input } from '@deepseek-ai/dsh-client-ui-primitives'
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
  /** 服务端/存储层错误（保存失败等），弹窗顶部以 alert 显示（遮罩外不可见的旧位置移除） */
  errorMessage?: string
  /** 工具列表分隔符（zh 顿号 / en 逗号）；缺省按 zh */
  locale?: 'zh' | 'en'
  /** 只读模式（详情查看）：字段全部禁用，无保存/测试/增删行，底部仅「关闭」。
   *  注意：当前 McpPanel 未启用该模式（readOnly 仅随 fileError 全局只读），
   *  保留供后续「详情查看」扩展。 */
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
  errorMessage,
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
  // 高级区（details）：校验失败时自动展开，保证折叠内错误可见
  const advancedRef = useRef<HTMLDetailsElement>(null)
  // 只读（详情查看）时所有输入一律禁用
  const locked = readOnly || busy

  /** 提交校验失败：记录错误并展开高级区（数字/超时错误在折叠内）。 */
  const failWith = (nextErrors: Record<string, string>): void => {
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length > 0) {
      advancedRef.current?.setAttribute('open', '')
    }
  }

  /** 正整数文本 → number；空/非数字返回 null。 */
  const toNumber = (value: string): number | null => {
    if (value.trim() === '') return null
    const n = Number(value)
    return Number.isFinite(n) ? n : null
  }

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
    // 数字字段：非数字/空直接拒绝，避免 NaN 静默写成 null 配置
    for (const key of [
      'toolCallTimeoutMs',
      'reconnectInitialDelayMs',
      'reconnectMaxDelayMs',
      'reconnectMaxAttempts',
    ] as const) {
      if (toNumber(form[key]) === null) next[key] = t('form.numberInvalid')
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
    failWith(nextErrors)
    if (Object.keys(nextErrors).length > 0) return
    onSave(buildEntry())
  }

  /** 弹窗内测试：先过表单校验，再以当前值发起连接测试 */
  const handleTest = async (): Promise<void> => {
    if (onTest === undefined) return
    const nextErrors = validate()
    failWith(nextErrors)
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

  /**
   * 官方 Input 的 className 落在最外层 wrapper 上（native input 在里面），
   * 因此布局与错误态都作用于 wrapper；错误边框用双类名提高特异性，
   * 以便覆盖官方 .wrap 的 0.5px 边框色。
   */
  const inputClass = (invalid: boolean): string =>
    invalid ? styles.fieldInput + ' ' + styles.inputInvalid : styles.fieldInput

  const kvRow = (
    rows: KvRow[],
    onChange: (rows: KvRow[]) => void,
    keyLabel: string,
    valueLabel: string,
  ) =>
    rows.map((row, i) => (
      <div className={styles.kvRow} key={i}>
        <Input
          className={styles.fieldInput + ' ' + styles.kvKey}
          value={row.key}
          placeholder={keyLabel}
          aria-label={keyLabel}
          onChange={(e) => onChange(updateRow(rows, i, { key: e.target.value }))}
          disabled={locked}
        />
        <Input
          className={styles.fieldInput + ' ' + styles.kvValue}
          type={masked ? 'password' : 'text'}
          value={row.value}
          placeholder={valueLabel}
          aria-label={valueLabel}
          onChange={(e) => onChange(updateRow(rows, i, { value: e.target.value }))}
          disabled={locked}
        />
        {/* 掩码切换编辑/查看均保留且可用（查看场景需要主动查看敏感值）；删除行仅编辑模式 */}
        <Button
          size="sm"
          variant="ghost"
          className={styles.maskToggle}
          onClick={() => setMasked(!masked)}
          disabled={busy}
        >
          {masked ? t('form.show') : t('form.hide')}
        </Button>
        {!readOnly && (
          <Button
            size="sm"
            variant="ghost"
            className={styles.removeRow}
            aria-label={t('form.removeRow')}
            onClick={() => onChange(rows.filter((_, j) => j !== i))}
            disabled={locked}
          >
            ×
          </Button>
        )}
      </div>
    ))

  return (
    <div className={styles.editor}>
      {errorMessage !== undefined && errorMessage !== '' && (
        <p className={styles.errorSummary} role="alert">
          {t('editor.saveFailed', { message: errorMessage })}
        </p>
      )}
      <div className={styles.field}>
        <label className={styles.label} htmlFor="dmm-id">
          {t('form.id')}
        </label>
        <Input
          id="dmm-id"
          className={inputClass(errors.id !== undefined)}
          value={form.id}
          placeholder={entry === null ? 'mcp-' : undefined}
          onChange={(e) => onIdChange(e.target.value)}
          disabled={locked}
          aria-invalid={errors.id !== undefined}
          aria-describedby={errors.id !== undefined ? 'dmm-id-error' : undefined}
        />
        {errors.id !== undefined ? (
          <p id="dmm-id-error" className={styles.invalid}>
            {errors.id}
          </p>
        ) : (
          <p className={styles.hint}>{t('form.idHint')}</p>
        )}
      </div>
      <div className={styles.field}>
        <label className={styles.label} htmlFor="dmm-serverName">
          {t('form.serverName')}
        </label>
        <Input
          id="dmm-serverName"
          className={inputClass(errors.serverName !== undefined)}
          value={form.serverName}
          onChange={(e) => onServerNameChange(e.target.value)}
          disabled={locked}
          aria-invalid={errors.serverName !== undefined}
          aria-describedby={errors.serverName !== undefined ? 'dmm-serverName-error' : undefined}
        />
        {errors.serverName !== undefined ? (
          <p id="dmm-serverName-error" className={styles.invalid}>
            {errors.serverName}
          </p>
        ) : (
          <p className={styles.hint}>{t('form.serverNameHint')}</p>
        )}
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
            <label className={styles.label} htmlFor="dmm-command">
              {t('form.command')}
            </label>
            <Input
              id="dmm-command"
              className={inputClass(errors.command !== undefined)}
              value={form.command}
              onChange={(e) => update({ command: e.target.value })}
              disabled={locked}
              aria-invalid={errors.command !== undefined}
              aria-describedby={errors.command !== undefined ? 'dmm-command-error' : undefined}
            />
            {errors.command !== undefined && (
              <p id="dmm-command-error" className={styles.invalid}>
                {errors.command}
              </p>
            )}
          </div>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="dmm-args">
              {t('form.args')}
            </label>
            <textarea
              id="dmm-args"
              className={styles.textarea}
              value={form.argsText}
              onChange={(e) => update({ argsText: e.target.value })}
              disabled={locked}
            />
          </div>
          <div className={styles.field}>
            <span className={styles.label}>{t('form.env')}</span>
            {kvRow(
              form.envRows,
              (rows) => update({ envRows: rows }),
              t('form.envKey'),
              t('form.envValue'),
            )}
            {!readOnly && (
              <Button
                size="sm"
                variant="outline"
                className={styles.addRow}
                onClick={() => update({ envRows: [...form.envRows, { key: '', value: '' }] })}
                disabled={locked}
              >
                {t('form.addRow')}
              </Button>
            )}
          </div>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="dmm-cwd">
              {t('form.cwd')}
            </label>
            <Input
              id="dmm-cwd"
              className={styles.fieldInput}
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
            <label className={styles.label} htmlFor="dmm-url">
              {t('form.url')}
            </label>
            <Input
              id="dmm-url"
              className={inputClass(errors.url !== undefined)}
              value={form.url}
              onChange={(e) => update({ url: e.target.value })}
              disabled={locked}
              aria-invalid={errors.url !== undefined}
              aria-describedby={errors.url !== undefined ? 'dmm-url-error' : undefined}
            />
            {errors.url !== undefined && (
              <p id="dmm-url-error" className={styles.invalid}>
                {errors.url}
              </p>
            )}
          </div>
          <div className={styles.field}>
            <span className={styles.label}>{t('form.headers')}</span>
            {kvRow(
              form.headersRows,
              (rows) => update({ headersRows: rows }),
              t('form.envKey'),
              t('form.envValue'),
            )}
            {!readOnly && (
              <Button
                size="sm"
                variant="outline"
                className={styles.addRow}
                onClick={() =>
                  update({ headersRows: [...form.headersRows, { key: '', value: '' }] })
                }
                disabled={locked}
              >
                {t('form.addRow')}
              </Button>
            )}
          </div>
        </>
      )}
      <details ref={advancedRef} className={styles.advanced}>
        {/* ic_ds_chevron_down_outline_14 — pixel-identical to the official
            IconChevronDownOutlineMedium, inlined; 展开态旋转 180° 提供折叠 affordance */}
        <summary className={styles.advancedSummary}>
          {t('form.advanced')}
          <svg
            className={styles.advancedChevron}
            width={14}
            height={14}
            viewBox="0 0 14 14"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            aria-hidden="true"
          >
            <path
              d="M11.8486 5.5L11.4238 5.92383L8.69727 8.65137C8.44157 8.90706 8.21562 9.13382 8.01172 9.29785C7.79912 9.46883 7.55595 9.61756 7.25 9.66602C7.08435 9.69222 6.91565 9.69222 6.75 9.66602C6.44405 9.61756 6.20088 9.46883 5.98828 9.29785C5.78438 9.13382 5.55843 8.90706 5.30273 8.65137L2.57617 5.92383L2.15137 5.5L3 4.65137L3.42383 5.07617L6.15137 7.80273C6.42595 8.07732 6.59876 8.24849 6.74023 8.3623C6.87291 8.46904 6.92272 8.47813 6.9375 8.48047C6.97895 8.48703 7.02105 8.48703 7.0625 8.48047C7.07728 8.47813 7.12709 8.46904 7.25977 8.3623C7.40124 8.24849 7.57405 8.07732 7.84863 7.80273L10.5762 5.07617L11 4.65137L11.8486 5.5Z"
              fill="currentColor"
            />
          </svg>
        </summary>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="dmm-timeout">
            {t('form.toolCallTimeoutMs')}
          </label>
          <Input
            id="dmm-timeout"
            className={inputClass(errors.toolCallTimeoutMs !== undefined)}
            value={form.toolCallTimeoutMs}
            onChange={(e) => update({ toolCallTimeoutMs: e.target.value })}
            disabled={locked}
            aria-invalid={errors.toolCallTimeoutMs !== undefined}
            aria-describedby={
              errors.toolCallTimeoutMs !== undefined ? 'dmm-timeout-error' : undefined
            }
          />
          {errors.toolCallTimeoutMs !== undefined && (
            <p id="dmm-timeout-error" className={styles.invalid}>
              {errors.toolCallTimeoutMs}
            </p>
          )}
        </div>
        <Checkbox
          className={styles.checkRow}
          checked={form.failOnStartupError}
          label={t('form.failOnStartupError')}
          onChange={(next) => update({ failOnStartupError: next })}
          disabled={locked}
        />
        <Checkbox
          className={styles.checkRow}
          checked={form.reconnectEnabled}
          label={t('form.reconnectEnabled')}
          onChange={(next) => update({ reconnectEnabled: next })}
          disabled={locked}
        />
        <div className={styles.field}>
          <label className={styles.label} htmlFor="dmm-reconnect-initial">
            {t('form.reconnectInitialDelayMs')}
          </label>
          <Input
            id="dmm-reconnect-initial"
            className={inputClass(errors.reconnectInitialDelayMs !== undefined)}
            value={form.reconnectInitialDelayMs}
            onChange={(e) => update({ reconnectInitialDelayMs: e.target.value })}
            disabled={locked}
            aria-invalid={errors.reconnectInitialDelayMs !== undefined}
            aria-describedby={
              errors.reconnectInitialDelayMs !== undefined
                ? 'dmm-reconnect-initial-error'
                : undefined
            }
          />
          {errors.reconnectInitialDelayMs !== undefined && (
            <p id="dmm-reconnect-initial-error" className={styles.invalid}>
              {errors.reconnectInitialDelayMs}
            </p>
          )}
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="dmm-reconnect-maxdelay">
            {t('form.reconnectMaxDelayMs')}
          </label>
          <Input
            id="dmm-reconnect-maxdelay"
            className={inputClass(errors.reconnectMaxDelayMs !== undefined)}
            value={form.reconnectMaxDelayMs}
            onChange={(e) => update({ reconnectMaxDelayMs: e.target.value })}
            disabled={locked}
            aria-invalid={errors.reconnectMaxDelayMs !== undefined}
            aria-describedby={
              errors.reconnectMaxDelayMs !== undefined ? 'dmm-reconnect-maxdelay-error' : undefined
            }
          />
          {errors.reconnectMaxDelayMs !== undefined && (
            <p id="dmm-reconnect-maxdelay-error" className={styles.invalid}>
              {errors.reconnectMaxDelayMs}
            </p>
          )}
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="dmm-reconnect-attempts">
            {t('form.reconnectMaxAttempts')}
          </label>
          <Input
            id="dmm-reconnect-attempts"
            className={inputClass(errors.reconnectMaxAttempts !== undefined)}
            value={form.reconnectMaxAttempts}
            onChange={(e) => update({ reconnectMaxAttempts: e.target.value })}
            disabled={locked}
            aria-invalid={errors.reconnectMaxAttempts !== undefined}
            aria-describedby={
              errors.reconnectMaxAttempts !== undefined ? 'dmm-reconnect-attempts-error' : undefined
            }
          />
          {errors.reconnectMaxAttempts !== undefined && (
            <p id="dmm-reconnect-attempts-error" className={styles.invalid}>
              {errors.reconnectMaxAttempts}
            </p>
          )}
        </div>
      </details>
      <div className={styles.dialogFoot}>
        {readOnly ? (
          <Button variant="primary" size="sm" className={styles.save} onClick={onCancel}>
            {t('modal.close')}
          </Button>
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
              <Button
                size="sm"
                variant="outline"
                className={styles.testBtn}
                onClick={() => void handleTest()}
                disabled={locked || testing}
              >
                {testing ? t('card.testing') : t('editor.test')}
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              className={styles.discard}
              onClick={onCancel}
              disabled={locked || testing}
            >
              {t('editor.discard')}
            </Button>
            <Button
              size="sm"
              variant="primary"
              className={styles.save}
              onClick={handleSave}
              disabled={locked || testing}
            >
              {busy ? t('editor.saving') : t('editor.save')}
            </Button>
          </>
        )}
      </div>
    </div>
  )
}
