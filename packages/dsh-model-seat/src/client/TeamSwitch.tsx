/**
 * 团队协作开关（设计文档 §3.4）：只画「用户组图标 + 官方 Switch」，不画文字 label。
 *
 * 数据面全部来自容器：`enabled` 是官方 agentTeam 投影，写入走 `selectTeamMode`。
 * 组件只持有局部交互状态（pending / 失败文案 / toast / 停用确认弹窗），不做乐观更新——
 * Switch 始终等于投影值，失败时自然停在原状态，只把原因摊给用户。
 */
import { useEffect, useRef, useState } from 'react'
import {
  Button,
  IconUsersOutlineRegular,
  Modal,
  Switch,
  Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { TEAM_UNAVAILABLE, type SeatT, type SeatTier } from './types.js'
import css from './team.module.css'

/** toast 停留时长：2.4s 后自动卸载（设计文档 §3.4）。 */
const TOAST_MS = 2400

/** busy 期间吞掉关闭意图：同一个回调同时禁用 Esc 与遮罩点击。 */
const ignore = (): void => undefined

export interface TeamSwitchProps {
  /** 官方 agentTeam 投影；undefined = 该会话没有团队协作能力，整段不渲染。 */
  enabled: boolean | undefined
  /** 官方 modelSelection.lastUsed !== null：已记录过模型选择，停用要二次确认。 */
  selectionRecorded: boolean
  /** 会话锁定：只能看不能改（点击不弹确认）。 */
  locked: boolean
  /** 工具行宽度档位：compact 只保留 Switch。 */
  tier: SeatTier
  /** 提交开关状态；null = 成功，否则是失败描述。 */
  selectTeamMode: (enabled: boolean) => Promise<string | null>
  /** 命名空间绑定的文案函数。 */
  t: SeatT
}

/**
 * 团队协作开关。投影不可用（能力缺失 / 子代理会话）时整段不渲染。
 * @param props - 投影值、锁定态、档位、提交函数与文案函数。
 */
export function TeamSwitch(props: TeamSwitchProps) {
  const { enabled } = props
  if (enabled === undefined) return null
  return <TeamSwitchView {...props} enabled={enabled} />
}

/** 投影可用后的真实开关：hooks 全在这一层，上层只做早退。 */
function TeamSwitchView(props: TeamSwitchProps & { enabled: boolean }) {
  const { enabled, selectionRecorded, locked, tier, selectTeamMode, t } = props
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<{ text: string; seq: number } | null>(null)
  const [confirming, setConfirming] = useState(false)
  const switchRef = useRef<HTMLSpanElement | null>(null)
  const seqRef = useRef(0)

  // toast 到点自动消失；seq 让同一句文案再次出现时也重新播放入场动画。
  useEffect(() => {
    if (toast === null) return
    const timer = window.setTimeout(() => setToast(null), TOAST_MS)
    return () => window.clearTimeout(timer)
  }, [toast])

  /**
   * 把焦点还给 Switch。官方 Modal 只负责挂载时聚焦（data-modal-autofocus），
   * 关闭时不还原；而 Switch 在 pending 期间是 disabled，同步 focus 会落空，
   * 所以延到下一帧再抢回来。
   */
  const restoreFocus = (): void => {
    window.setTimeout(() => {
      switchRef.current?.querySelector<HTMLElement>('button[role="switch"]')?.focus()
    }, 0)
  }

  /** 提交一次开关；成功才更新 toast 并关闭确认弹窗，失败只记录错误。 */
  const commit = async (next: boolean): Promise<void> => {
    setPending(true)
    setError(null)
    let failure: string | null
    try {
      failure = (await selectTeamMode(next)) ?? null
    } catch (reason) {
      failure = reason instanceof Error ? reason.message : String(reason)
    }
    setPending(false)
    if (failure !== null) {
      // 不乐观更新：Switch 仍绑投影值，这里只把失败原因摊给用户。
      setError(
        failure === TEAM_UNAVAILABLE
          ? t('team.unavailable')
          : t('team.failed', { message: failure }),
      )
      return
    }
    setConfirming(false)
    seqRef.current += 1
    setToast({ text: next ? t('team.enabled') : t('team.disabled'), seq: seqRef.current })
    restoreFocus()
  }

  /** 取消停用（或点关闭）：清掉错误、收回焦点。 */
  const closeConfirm = (): void => {
    if (pending) return
    setConfirming(false)
    setError(null)
    restoreFocus()
  }

  /** 开关点击：关闭且本会话记录过模型选择时先确认，其余直接提交。 */
  const onChange = (next: boolean): void => {
    if (locked || pending) return
    if (!next && selectionRecorded) {
      setError(null)
      setConfirming(true)
      return
    }
    void commit(next)
  }

  const state = pending ? 'pending' : error !== null ? 'failed' : 'idle'
  /** hover 提示：锁定时解释不可改，否则按当前状态说明。 */
  const hint = locked
    ? t('team.locked')
    : enabled
      ? t('team.descriptionOn')
      : t('team.descriptionOff')
  return (
    <span
      className={css.team}
      data-dsh-model-seat-team=""
      data-seat-tier={tier}
      data-seat-state={state}
      data-locked={locked ? 'true' : undefined}
    >
      <Tooltip label={hint} side="top" delayMs={300} maxWidth={280} portal>
        <span ref={switchRef} className={css.switchWrap} data-seat-team-switch="">
          <IconUsersOutlineRegular size={14} className={css.teamIcon} />
          <Switch
            checked={enabled}
            label={t('team.label')}
            disabled={locked || pending}
            title={locked ? t('team.locked') : undefined}
            onChange={onChange}
          />
        </span>
      </Tooltip>
      {error !== null && !confirming && (
        <span className={css.error} role="alert" data-seat-team-error="">
          {error}
        </span>
      )}
      {toast !== null && (
        <span key={toast.seq} className={css.toast} role="status" data-seat-team-toast="">
          {toast.text}
        </span>
      )}
      <Modal
        open={confirming}
        tone="warning"
        title={t('team.confirmTitle')}
        closeLabel={t('team.confirmClose')}
        className={css.confirm}
        contentClassName={css.confirmContent}
        onClose={pending ? ignore : closeConfirm}
        footer={
          <>
            <Button
              variant="outline"
              data-modal-autofocus=""
              data-seat-team-cancel=""
              disabled={pending}
              onClick={closeConfirm}
            >
              {t('team.confirmCancel')}
            </Button>
            <Button
              variant="primary"
              data-seat-team-ok=""
              disabled={pending}
              onClick={() => void commit(false)}
            >
              {t('team.confirmOk')}
            </Button>
          </>
        }
      >
        <div className={css.confirmBody} data-seat-team-confirm="">
          <p className={css.confirmText}>{t('team.confirmDescription')}</p>
          <p className={css.confirmWarning}>{t('team.confirmWarning')}</p>
          {error !== null && (
            <p className={css.confirmError} role="alert" data-seat-team-error="">
              {error}
            </p>
          )}
        </div>
      </Modal>
    </span>
  )
}
