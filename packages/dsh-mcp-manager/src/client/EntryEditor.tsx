import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Button,
  IconChevronDownOutlineRegular,
  IconCloseOutlineRegular,
  IconPlusOutlineRegular,
  IconPlayOutlineRegular,
  IconSlidersTwoOutlineRegular,
  Input,
  SegmentedControl,
  Switch,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { McpServerEntry } from '../model.js'
import { TestResultView } from './TestResultView.js'
import { McpDialog } from './McpDialog.js'
import styles from './mcp-editor.module.css'

// 与 ../model.ts 的 SERVER_NAME_PATTERN 保持一致的本地副本：client 模块表
// （dsh-client-modules）不提供 @deepseek-ai/schemastery，不能运行时引入 model.ts
// （其顶层 z.object 副作用会带入 schemastery）。此处仅做输入校验，纯字符串正则。
const SERVER_NAME_PATTERN = /^[A-Za-z0-9_-]{1,32}$/
const URL_PATTERN = /^https?:\/\//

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
  /** 服务端/存储层错误（保存失败等），弹窗顶部以 alert 显示 */
  errorMessage?: string
  /** 工具列表分隔符（zh 顿号 / en 逗号）；缺省按 zh */
  locale?: 'zh' | 'en'
  /** 只读模式（详情查看）：字段全部禁用，无保存/测试/增删行，底部仅「关闭」 */
  readOnly?: boolean
  /** 弹窗标题与说明；缺省按 entry 是否为 null 取「新增 / 编辑」文案 */
  title?: string
  description?: string
  closeLabel: string
  onSave(entry: McpServerEntry): void
  onCancel(): void
  /** 弹窗内「测试连接」：以当前表单值发起连接测试（保存前验证配置） */
  onTest?(entry: McpServerEntry): Promise<TestOutcome>
}

interface KvRow {
  key: string
  value: string
  /** 该行是否明文显示（默认掩码；逐行独立，查看一个密钥不会连带暴露其他行） */
  revealed?: boolean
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

/** 校验错误的字段 id（同时是 DOM id 与跳转锚点）；`cwd` 不参与校验，只借这套 id 生成 */
type FieldKey =
  | 'id'
  | 'serverName'
  | 'command'
  | 'cwd'
  | 'url'
  | 'toolCallTimeoutMs'
  | 'reconnectInitialDelayMs'
  | 'reconnectMaxDelayMs'
  | 'reconnectMaxAttempts'

const FIELD_DOM_ID: Record<FieldKey, string> = {
  id: 'dmm-id',
  serverName: 'dmm-serverName',
  command: 'dmm-command',
  cwd: 'dmm-cwd',
  url: 'dmm-url',
  toolCallTimeoutMs: 'dmm-timeout',
  reconnectInitialDelayMs: 'dmm-reconnect-initial',
  reconnectMaxDelayMs: 'dmm-reconnect-maxdelay',
  reconnectMaxAttempts: 'dmm-reconnect-attempts',
}
/** 摘要里错误的展示顺序（与表单自上而下的阅读顺序一致） */
const FIELD_ORDER: FieldKey[] = [
  'id',
  'serverName',
  'command',
  'url',
  'toolCallTimeoutMs',
  'reconnectInitialDelayMs',
  'reconnectMaxDelayMs',
  'reconnectMaxAttempts',
]
/** 落在「高级设置」折叠里的字段：跳转前必须先展开，否则焦点目标不可见 */
const ADVANCED_FIELDS: FieldKey[] = [
  'toolCallTimeoutMs',
  'reconnectInitialDelayMs',
  'reconnectMaxDelayMs',
  'reconnectMaxAttempts',
]

const NUMBER_FIELDS: FieldKey[] = [
  'toolCallTimeoutMs',
  'reconnectInitialDelayMs',
  'reconnectMaxDelayMs',
  'reconnectMaxAttempts',
]

function initialForm(entry: McpServerEntry | null): EditorForm {
  if (entry === null) {
    return {
      id: '',
      serverName: '',
      transport: 'stdio',
      command: '',
      argsText: '',
      envRows: [],
      cwd: '',
      url: '',
      headersRows: [],
      toolCallTimeoutMs: '60000',
      failOnStartupError: false,
      reconnectEnabled: true,
      reconnectInitialDelayMs: '500',
      reconnectMaxDelayMs: '30000',
      reconnectMaxAttempts: '10',
    }
  }
  // 外部条目可能来自全局配置解析，env/headers 等字段可能缺省；防御式读取
  const toRows = (source: Record<string, string> | undefined): KvRow[] =>
    Object.entries(source ?? {}).map(([key, value]) => ({ key, value }))
  return {
    id: entry.id,
    serverName: entry.serverName,
    transport: entry.transport,
    command: entry.command ?? '',
    argsText: entry.args.join('\n'),
    envRows: toRows(entry.env),
    cwd: entry.cwd,
    url: entry.url ?? '',
    headersRows: toRows(entry.headers),
    toolCallTimeoutMs: String(entry.toolCallTimeoutMs),
    failOnStartupError: entry.failOnStartupError,
    reconnectEnabled: entry.reconnect.enabled,
    reconnectInitialDelayMs: String(entry.reconnect.initialDelayMs),
    reconnectMaxDelayMs: String(entry.reconnect.maxDelayMs),
    reconnectMaxAttempts: String(entry.reconnect.maxAttempts),
  }
}

/** 正整数文本 → number；空/非数字返回 null。 */
function toNumber(value: string): number | null {
  if (value.trim() === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

/** 下一帧执行（等错误摘要/折叠区渲染出来再移动焦点）；无 rAF 的宿主回落 setTimeout。 */
function nextFrame(fn: () => void): void {
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(fn)
  else setTimeout(fn, 0)
}

/**
 * 编辑表单（弹窗主体）。分区呈现：标识 → 传输方式 → 连接配置 → 高级设置，
 * 高级区是受控折叠（校验失败时**不**粗暴展开，而是由错误摘要的跳转链接按需展开并聚焦）。
 *
 * 弹窗外壳（尺寸、滚动区、常驻动作条、焦点管理）在 {@link McpDialog}；
 * 测试结果与结果弹窗共用 {@link TestResultView}。
 */
export function EntryEditor({
  entry,
  existingIds,
  existingServerNames,
  t,
  busy,
  errorMessage,
  readOnly = false,
  title,
  description,
  closeLabel,
  onSave,
  onCancel,
  onTest,
}: EntryEditorProps): JSX.Element {
  const [form, setForm] = useState<EditorForm>(() => initialForm(entry))
  const [errors, setErrors] = useState<Partial<Record<FieldKey, string>>>({})
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testOutcome, setTestOutcome] = useState<TestOutcome | undefined>(undefined)
  /** 新增模式 id 建议：用户手改过 id 后不再自动覆盖 */
  const idEditedRef = useRef(false)
  /** 错误摘要容器：校验失败后把焦点移过去（键盘/读屏用户立刻知道出了什么） */
  const summaryRef = useRef<HTMLDivElement>(null)
  const locked = readOnly || busy
  const editing = entry !== null
  const dialogTitle = title ?? t(editing ? 'editor.edit' : 'editor.new')
  const dialogDescription = description ?? t(editing ? 'editor.editHint' : 'editor.newHint')
  const errorFields = FIELD_ORDER.filter((field) => errors[field] !== undefined)

  // 高级区里有报错时自动展开一次：错误不该藏在看不见的地方（仅在错误集合变化时触发）
  const advancedHasError = errorFields.some((field) => ADVANCED_FIELDS.includes(field))
  useEffect(() => {
    if (advancedHasError) setAdvancedOpen(true)
  }, [advancedHasError])

  const aria = (field: FieldKey): Record<string, unknown> =>
    errors[field] === undefined
      ? {}
      : { 'aria-invalid': true, 'aria-describedby': `${FIELD_DOM_ID[field]}-error` }

  const inputClass = (field: FieldKey): string =>
    errors[field] === undefined ? styles.fieldInput : styles.fieldInput + ' ' + styles.inputInvalid

  const update = (patch: Partial<EditorForm>): void => {
    setForm((f) => ({ ...f, ...patch }))
  }

  /** id/serverName 实时校验：正则 + 冲突（排除自身） */
  const validateName = (field: 'id' | 'serverName', value: string): void => {
    setErrors((prev) => {
      const next = { ...prev }
      if (field === 'serverName') {
        if (!SERVER_NAME_PATTERN.test(value)) {
          next.serverName = t('form.serverNameInvalid')
          return next
        }
        if (existingServerNames.includes(value) && value !== entry?.serverName) {
          next.serverName = t('form.conflict', { field: t('form.serverName'), value })
          return next
        }
      } else if (existingIds.includes(value) && value !== entry?.id) {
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

  /** 保存/测试前的全量校验，返回错误表（空表表示通过） */
  const validate = (): Partial<Record<FieldKey, string>> => {
    const next: Partial<Record<FieldKey, string>> = {}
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
    for (const key of NUMBER_FIELDS) {
      if (toNumber(form[key]) === null) next[key] = t('form.numberInvalid')
    }
    return next
  }

  /**
   * 校验失败：写入错误表，把焦点移到错误摘要（WCAG 的做法——摘要可聚焦、条目链接到
   * 出错字段），而不是让用户自己找红字。
   */
  const failWith = (nextErrors: Partial<Record<FieldKey, string>>): void => {
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length === 0) return
    // 摘要此刻可能还没挂载/还没滚动到可视区，下一帧再聚焦
    nextFrame(() => summaryRef.current?.focus())
  }

  /** 点错误摘要里的条目：展开所在分区 → 聚焦到出错字段 */
  const jumpTo = (field: FieldKey): void => {
    if (ADVANCED_FIELDS.includes(field)) setAdvancedOpen(true)
    const focus = (): void => {
      const el = document.getElementById(FIELD_DOM_ID[field])
      el?.focus()
      // jsdom 没有 scrollIntoView，宿主也可能裁剪它：有则滚到视野中央
      el?.scrollIntoView?.({ block: 'center' })
    }
    // 高级区刚展开时目标尚未挂载，等两帧（一次提交、一次布局）
    nextFrame(() => nextFrame(focus))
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

  const updateRow = (rows: KvRow[], index: number, patch: Partial<KvRow>): KvRow[] =>
    rows.map((row, i) => (i === index ? { ...row, ...patch } : row))

  /**
   * 键值行（env / headers 共用）：左边一对输入、右边动作按钮。
   * 掩码逐行独立——查看一个密钥不会连带把其他行的值也暴露出来。
   */
  const kvList = (
    rows: KvRow[],
    onChange: (rows: KvRow[]) => void,
    keyLabel: string,
    valueLabel: string,
    emptyLabel: string,
  ): ReactNode => (
    <div className={styles.kvList}>
      {rows.length === 0 && <p className={styles.kvEmpty}>{emptyLabel}</p>}
      {rows.map((row, i) => (
        <div className={styles.kvRow} key={i}>
          <div className={styles.kvFields}>
            <Input
              className={styles.fieldInput}
              value={row.key}
              placeholder={keyLabel}
              aria-label={keyLabel}
              onChange={(e) => onChange(updateRow(rows, i, { key: e.target.value }))}
              disabled={locked}
            />
            <Input
              className={styles.fieldInput}
              type={row.revealed === true ? 'text' : 'password'}
              value={row.value}
              placeholder={valueLabel}
              aria-label={valueLabel}
              onChange={(e) => onChange(updateRow(rows, i, { value: e.target.value }))}
              disabled={locked}
            />
          </div>
          <div className={styles.kvActions}>
            {/* 掩码切换编辑/查看均保留且可用（查看场景需要主动查看敏感值）。
                `data-mcp-reveal` / `data-mcp-remove-row` 是测试与探针的稳定钩子
                （官方组件不保证类名，自己的标记类又会撞样式守卫的死类校验）。 */}
            <Button
              size="sm"
              variant="ghost"
              data-mcp-reveal
              aria-label={row.revealed === true ? t('form.hide') : t('form.show')}
              title={row.revealed === true ? t('form.hide') : t('form.show')}
              onClick={() => onChange(updateRow(rows, i, { revealed: row.revealed !== true }))}
              disabled={busy}
            >
              {row.revealed === true ? t('form.hide') : t('form.show')}
            </Button>
            {!readOnly && (
              <Button
                size="sm"
                variant="ghost"
                data-mcp-remove-row
                className={styles.iconOnly}
                aria-label={t('form.removeRow')}
                title={t('form.removeRow')}
                icon={<IconCloseOutlineRegular size={14} />}
                onClick={() => onChange(rows.filter((_, j) => j !== i))}
                disabled={locked}
              />
            )}
          </div>
        </div>
      ))}
      {!readOnly && (
        <Button
          size="sm"
          variant="outline"
          className={styles.addRow}
          icon={<IconPlusOutlineRegular size={14} />}
          onClick={() => onChange([...rows, { key: '', value: '' }])}
          disabled={locked}
        >
          {t('form.addRow')}
        </Button>
      )}
    </div>
  )

  const field = (
    key: FieldKey,
    label: string,
    control: ReactNode,
    hint?: string,
    className?: string,
  ): ReactNode => (
    <div className={className ?? styles.field}>
      <label className={styles.label} htmlFor={FIELD_DOM_ID[key]}>
        {label}
      </label>
      {control}
      {errors[key] !== undefined ? (
        <p id={`${FIELD_DOM_ID[key]}-error`} className={styles.invalid}>
          {errors[key]}
        </p>
      ) : hint !== undefined ? (
        <p className={styles.hint}>{hint}</p>
      ) : null}
    </div>
  )

  const numberField = (key: FieldKey, label: string, value: string): ReactNode =>
    field(
      key,
      label,
      <Input
        id={FIELD_DOM_ID[key]}
        className={inputClass(key)}
        value={value}
        onChange={(e) => update({ [key]: e.target.value } as Partial<EditorForm>)}
        disabled={locked}
        {...aria(key)}
      />,
    )

  const switchRow = (
    label: string,
    checked: boolean,
    onChange: (next: boolean) => void,
  ): ReactNode => (
    <div className={styles.switchRow}>
      <Switch checked={checked} label={label} onChange={onChange} disabled={locked} />
      {/* 可见文案与 Switch 的 label 同源：对读屏隐藏这一份，避免同一名称被念两遍
          （官方 Switch 签名很窄，透传不了 aria-labelledby） */}
      <span className={styles.switchLabel} aria-hidden="true">
        {label}
      </span>
    </div>
  )

  const footer = readOnly ? (
    <Button variant="primary" className={styles.save} onClick={onCancel}>
      {t('modal.close')}
    </Button>
  ) : (
    <div className={styles.dialogFoot}>
      {testOutcome !== undefined && <TestResultView result={testOutcome} t={t} variant="inline" />}
      <div className={styles.dialogFootRow}>
        {onTest !== undefined && (
          <Button
            variant="outline"
            className={styles.testBtn}
            icon={<IconPlayOutlineRegular size={14} />}
            onClick={() => void handleTest()}
            disabled={locked || testing}
          >
            {testing ? t('card.testing') : t('editor.test')}
          </Button>
        )}
        <span className={styles.dialogFootFill} />
        <Button variant="ghost" onClick={onCancel} disabled={locked || testing}>
          {t('editor.discard')}
        </Button>
        <Button
          variant="primary"
          className={styles.save}
          onClick={handleSave}
          disabled={locked || testing}
        >
          {busy ? t('editor.saving') : t('editor.save')}
        </Button>
      </div>
    </div>
  )

  return (
    <McpDialog
      title={dialogTitle}
      description={dialogDescription}
      closeLabel={closeLabel}
      size="form"
      busy={busy}
      footer={footer}
      onClose={onCancel}
    >
      <div className={styles.editor} data-mcp-editor>
        {errorMessage !== undefined && errorMessage !== '' && (
          <p className={styles.errorSummary} role="alert">
            {t('editor.saveFailed', { message: errorMessage })}
          </p>
        )}
        {errorFields.length > 0 && (
          <div
            className={styles.errorSummary}
            role="alert"
            tabIndex={-1}
            ref={summaryRef}
            aria-labelledby="dmm-error-title"
          >
            <p className={styles.errorTitle} id="dmm-error-title">
              {t('form.errorTitle', { n: String(errorFields.length) })}
            </p>
            <ul className={styles.errorList}>
              {errorFields.map((key) => (
                <li key={key}>
                  <button type="button" className={styles.errorLink} onClick={() => jumpTo(key)}>
                    {errors[key]}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        <section className={styles.section} data-mcp-section="identity">
          <h3 className={styles.sectionTitle}>{t('form.sectionIdentity')}</h3>
          <div className={styles.grid}>
            {field(
              'id',
              t('form.id'),
              <Input
                id={FIELD_DOM_ID.id}
                className={inputClass('id')}
                value={form.id}
                placeholder={entry === null ? 'mcp-' : undefined}
                onChange={(e) => onIdChange(e.target.value)}
                disabled={locked}
                {...aria('id')}
              />,
              t('form.idHint'),
            )}
            {field(
              'serverName',
              t('form.serverName'),
              <Input
                id={FIELD_DOM_ID.serverName}
                className={inputClass('serverName')}
                value={form.serverName}
                onChange={(e) => onServerNameChange(e.target.value)}
                disabled={locked}
                {...aria('serverName')}
              />,
              t('form.serverNameHint'),
            )}
          </div>
        </section>

        <section className={styles.section} data-mcp-section="transport">
          <h3 className={styles.sectionTitle}>{t('form.sectionTransport')}</h3>
          {/* 官方 SegmentedControl：tablist 语义 + 方向键走查，替掉自绘的两个裸 radio */}
          <SegmentedControl
            id="dmm-transport"
            label={t('form.transport')}
            value={form.transport}
            options={[
              { value: 'stdio', label: t('form.transportStdio') },
              { value: 'streamable-http', label: t('form.transportHttp') },
            ]}
            onChange={(next) => update({ transport: next })}
            disabled={locked}
          />
        </section>

        <section className={styles.section} data-mcp-section="connection">
          <h3 className={styles.sectionTitle}>{t('form.sectionConnection')}</h3>
          {form.transport === 'stdio' ? (
            <div className={styles.grid}>
              {field(
                'command',
                t('form.command'),
                <Input
                  id={FIELD_DOM_ID.command}
                  className={inputClass('command')}
                  value={form.command}
                  onChange={(e) => update({ command: e.target.value })}
                  disabled={locked}
                  {...aria('command')}
                />,
                undefined,
                styles.field + ' ' + styles.wide,
              )}
              <div className={styles.field + ' ' + styles.wide}>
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
                <p className={styles.hint}>{t('form.argsHint')}</p>
              </div>
              <div className={styles.field + ' ' + styles.wide}>
                <span className={styles.label}>{t('form.env')}</span>
                {kvList(
                  form.envRows,
                  (rows) => update({ envRows: rows }),
                  t('form.envKey'),
                  t('form.envValue'),
                  t('form.envEmpty'),
                )}
                <p className={styles.hint}>{t('form.envHint')}</p>
              </div>
              {field(
                'cwd',
                t('form.cwd'),
                <Input
                  id={FIELD_DOM_ID.cwd}
                  className={styles.fieldInput}
                  value={form.cwd}
                  onChange={(e) => update({ cwd: e.target.value })}
                  disabled={locked}
                />,
                undefined,
                styles.field + ' ' + styles.wide,
              )}
            </div>
          ) : (
            <div className={styles.grid}>
              {field(
                'url',
                t('form.url'),
                <Input
                  id={FIELD_DOM_ID.url}
                  className={inputClass('url')}
                  value={form.url}
                  onChange={(e) => update({ url: e.target.value })}
                  disabled={locked}
                  {...aria('url')}
                />,
                undefined,
                styles.field + ' ' + styles.wide,
              )}
              <div className={styles.field + ' ' + styles.wide}>
                <span className={styles.label}>{t('form.headers')}</span>
                {kvList(
                  form.headersRows,
                  (rows) => update({ headersRows: rows }),
                  t('form.envKey'),
                  t('form.envValue'),
                  t('form.headersEmpty'),
                )}
                <p className={styles.hint}>{t('form.headersHint')}</p>
              </div>
            </div>
          )}
        </section>

        <section className={styles.section} data-mcp-section="advanced">
          <button
            type="button"
            className={styles.disclosure}
            aria-expanded={advancedOpen}
            aria-controls="dmm-advanced"
            onClick={() => setAdvancedOpen(!advancedOpen)}
          >
            <IconSlidersTwoOutlineRegular size={14} />
            {t('form.sectionAdvanced')}
            <IconChevronDownOutlineRegular
              size={14}
              className={advancedOpen ? styles.chevronOpen : styles.chevron}
            />
          </button>
          {advancedOpen && (
            <div className={styles.grid} id="dmm-advanced">
              {numberField(
                'toolCallTimeoutMs',
                t('form.toolCallTimeoutMs'),
                form.toolCallTimeoutMs,
              )}
              {/* 开关行占两列中的一列，另一个留白；说明走 hint 行 */}
              {switchRow(t('form.failOnStartupError'), form.failOnStartupError, (next) =>
                update({ failOnStartupError: next }),
              )}
              {numberField(
                'reconnectInitialDelayMs',
                t('form.reconnectInitialDelayMs'),
                form.reconnectInitialDelayMs,
              )}
              {numberField(
                'reconnectMaxDelayMs',
                t('form.reconnectMaxDelayMs'),
                form.reconnectMaxDelayMs,
              )}
              {numberField(
                'reconnectMaxAttempts',
                t('form.reconnectMaxAttempts'),
                form.reconnectMaxAttempts,
              )}
              {switchRow(t('form.reconnectEnabled'), form.reconnectEnabled, (next) =>
                update({ reconnectEnabled: next }),
              )}
              <p className={styles.hint + ' ' + styles.wide}>{t('form.advancedHint')}</p>
            </div>
          )}
        </section>
      </div>
    </McpDialog>
  )
}
