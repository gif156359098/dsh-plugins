// 设置行触发内容（覆盖官方 settings.trigger 单槽，priority -1）：
// 官方 SettingsRoot（sidebar.settings）把设置行内容委托给 settings.trigger 槽位——
// 官方 TriggerContent 只渲染图标 + 「设置」label；本组件同构图在行右端追加
// DSH 安装版本徽标（v 前缀），行布局/点击打开设置面板/连接指示全部由官方
// SettingsRoot 保留。触发按钮 flex:1 占满行宽，版本徽标 margin-left:auto 贴右。
// 版本不可确定（null）时仅保留官方图标 + label（视觉与官方无差异）。
import { useEffect, useState } from 'react'
import {
  IconSettingsOutlineMedium,
  IconSettingsOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import styles from './settings-trigger.module.css'

export interface SettingsTriggerContentProps {
  /** 由 sidebar.settings（SettingsRoot）的 renderSlot 传入：false = 56px 窄轨。 */
  wide?: boolean
  /** 版本获取（index.tsx 装配注入 fetch；测试注入 stub）。 */
  version: () => Promise<string | null>
  /** 翻译（相对键 'version.title' / 'version.trigger'）。 */
  t: (key: string, params?: Record<string, unknown>) => string
}

type VersionState = { kind: 'loading' } | { kind: 'hidden' } | { kind: 'ok'; value: string }

/** 显示形态统一 v 前缀（包版本号不含 v：'0.1.3-alpha.2' → 'v0.1.3-alpha.2'）。 */
function formatVersion(value: string): string {
  return value.startsWith('v') ? value : 'v' + value
}

export function SettingsTriggerContent(props: SettingsTriggerContentProps): JSX.Element {
  const { wide, version, t } = props
  const [state, setState] = useState<VersionState>({ kind: 'loading' })

  useEffect(() => {
    let alive = true
    void version().then((v) => {
      if (!alive) return
      setState(
        v === null || v.length === 0 ? { kind: 'hidden' } : { kind: 'ok', value: formatVersion(v) },
      )
    })
    return () => {
      alive = false
    }
  }, [version])

  const icon = wide ? (
    <IconSettingsOutlineRegular size={16} />
  ) : (
    <IconSettingsOutlineMedium size={18} />
  )

  if (wide === false) {
    // 窄轨：仅图标（同官方 TriggerContent rail 形态）；完整版本放 title 提示
    const title = state.kind === 'ok' ? t('version.title', { value: state.value }) : undefined
    return (
      <span className={styles.rail} title={title}>
        {icon}
      </span>
    )
  }

  return (
    <>
      {icon}
      <span className={styles.label}>{t('version.trigger')}</span>
      {state.kind === 'ok' ? (
        <span className={styles.version} title={t('version.title', { value: state.value })}>
          {state.value}
        </span>
      ) : null}
    </>
  )
}
