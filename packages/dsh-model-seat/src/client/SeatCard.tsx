/**
 * 配置卡片：控件顺序（形态 B —— 按住六点手柄拖拽排序）+ 新会话默认启用团队协作。
 *
 * 官方配置表单同构（照 dsh-turn-status 的 StatusCard 范式）：无卡片外壳、
 * 字段行之间 0.5px hairline、页脚只有 [失败提示][保存]；没有「放弃修改」——
 * 官方契约是「只有保存才写入；离开页面即丢弃全部暂存编辑」，所以状态机
 * （card-model.ts）随组件挂载/卸载生灭。
 *
 * 拖拽用原生 Pointer Events 自绘（仓库无 DnD 依赖）：手柄按下即 setPointerCapture，
 * 拖出按钮甚至拖出面板都还能收到 move/up；落位下标按「指针落在哪一行的竖向区间」
 * 现算。**键盘等价路径同一份状态机**：手柄聚焦后 ↑/↓ 直接移动一项（读屏与键盘
 * 用户不必真的拖）。排序只改暂存态，点「保存」才写 host 设置。
 */
import {
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import {
  IconDataOutlineRegular,
  IconDragHandleOutlineRegular,
  IconSlidersTwoOutlineRegular,
  IconUsersOutlineRegular,
  SettingsForm,
  Switch,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { createSeatCardModel } from './card-model.js'
import type { SeatItem } from './order.js'
import css from './seat-card.module.css'

/** 行首图标：与输入区工具行的三个控件同形（同一份官方图标）。 */
const ITEM_ICON: Record<SeatItem, typeof IconDataOutlineRegular> = {
  model: IconDataOutlineRegular,
  effort: IconSlidersTwoOutlineRegular,
  team: IconUsersOutlineRegular,
}

/** 拖拽中的位置：从哪一行拖起、当前指针落在哪一行。 */
interface DragState {
  /** 被拖动项在排列里的下标。 */
  from: number
  /** 指针当前所在行的下标（= 松手后的落位下标）。 */
  over: number
}

/** 卡片属性（由注册处注入官方 ConfigForm 与翻译函数）。 */
export interface SeatCardProps {
  /**
   * 页面索取的视图。`plugins.bundle.config` 只在 `page` 请求（表单本体）；
   * 保留该参数是为了对齐官方 `PluginConfigViewProps` 契约。
   */
  view?: 'summary' | 'page'
  /** 本包的设置命名空间（ctx.configForms.get('dsh-model-seat')）。 */
  scope: ConfigForm<unknown>
  /** 命名空间内的翻译函数（带 {name} 模板参数）。 */
  t: (key: string, params?: Record<string, unknown>) => string
}

/**
 * 渲染控件顺序配置卡片。
 * @param props - 视图、官方设置表单面与翻译函数。
 */
export function SeatCard({ view, scope, t }: SeatCardProps) {
  const model = useMemo(() => createSeatCardModel(scope), [scope])
  const state = useSyncExternalStore(model.subscribe, model.getSnapshot)
  const rowsRef = useRef<HTMLDivElement | null>(null)
  const [drag, setDrag] = useState<DragState | null>(null)
  // 组合包配置只被索取 page 视图；summary 由页面自绘的标题承担，这里保持无输出。
  if (view === 'summary') return null
  const saving = state.status === 'saving'
  // 保存期间锁住所有写入口：官方 ConfigForm 按 revision 栅栏排队，但连拖会让
  // 「最后一次」与按钮语义不一致（按钮已 disabled 时不该再排新写入）。
  const editable = state.writable && !saving

  /** 每一行的竖向区间（拖拽落位判定 + 落位线定位共用）。 */
  const rowRects = (): DOMRect[] =>
    Array.from(rowsRef.current?.children ?? []).map((child) => child.getBoundingClientRect())

  /** 指针落在哪一行（超出末行按末行算）。 */
  const indexAt = (clientY: number): number => {
    const rects = rowRects()
    if (rects.length === 0) return 0
    for (let index = 0; index < rects.length; index += 1) {
      if (clientY < rects[index].bottom) return index
    }
    return rects.length - 1
  }

  const startDrag = (event: ReactPointerEvent<HTMLButtonElement>, from: number): void => {
    if (!editable) return
    // preventDefault 防止按下时选中文本；指针捕获让拖出行外（甚至拖出面板）也不丢事件。
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    setDrag({ from, over: from })
  }

  const moveDrag = (event: ReactPointerEvent<HTMLButtonElement>): void => {
    if (drag === null) return
    const over = indexAt(event.clientY)
    if (over !== drag.over) setDrag({ from: drag.from, over })
  }

  const endDrag = (event: ReactPointerEvent<HTMLButtonElement>): void => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    if (drag === null) return
    const { from, over } = drag
    setDrag(null)
    if (from !== over) model.reorder(from, over)
  }

  const onHandleKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number): void => {
    if (!editable) return
    if (event.key === 'ArrowUp' && index > 0) {
      event.preventDefault()
      model.reorder(index, index - 1)
    } else if (event.key === 'ArrowDown' && index < state.order.length - 1) {
      event.preventDefault()
      model.reorder(index, index + 1)
    }
  }

  return (
    <div
      data-seat-order-card=""
      data-seat-order-state={JSON.stringify({
        ready: state.ready,
        writable: state.writable,
        overridden: state.overridden,
        orderReset: state.orderReset,
        dirty: state.dirty,
        status: state.status,
        committed: state.committed,
        team: state.team,
        committedTeam: state.committedTeam,
        teamOverridden: state.teamOverridden,
        teamReset: state.teamReset,
        teamDirty: state.teamDirty,
      })}
    >
      <SettingsForm
        labels={{
          unavailable: t('card.unavailable'),
          readOnly: t('card.readOnly'),
          saveFailed: t('card.saveFailed'),
          save: t('card.save'),
          saving: t('card.saving'),
        }}
        state={{
          available: state.ready,
          writable: state.writable,
          dirty: state.dirty && state.writable,
          invalid: false,
          saving,
          failed: state.status === 'error',
        }}
        onSave={() => void model.save()}
        onDiscard={model.discard}
      >
        <div className={css.form}>
          <div className={css.field}>
            <div className={css.head}>
              <span className={css.label} id="dms-order-title">
                {t('card.title')}
              </span>
              {state.overridden && !state.orderReset && (
                <span className={css.badges}>
                  <Tag tone="neutral">{t('card.overridden')}</Tag>
                  <button
                    type="button"
                    className={css.reset}
                    data-seat-order-reset=""
                    disabled={!editable}
                    onClick={() => void model.resetToDefault()}
                  >
                    {t('card.reset')}
                  </button>
                </span>
              )}
            </div>
            <p className={css.hint}>{t('card.hint')}</p>
            <div className={css.rows} role="group" aria-labelledby="dms-order-title" ref={rowsRef}>
              {state.order.map((item, index) => {
                const Icon = ITEM_ICON[item]
                const name = t(`card.item.${item}`)
                const dragging = drag !== null && drag.from === index
                // 落位线画在「松手后会被挤开的那一侧」：向上拖画在目标行上沿，向下拖画在下沿。
                const lineAbove = drag !== null && drag.over < drag.from && index === drag.over
                const lineBelow = drag !== null && drag.over > drag.from && index === drag.over
                const rowClass = [
                  css.row,
                  dragging ? css.dragging : '',
                  lineAbove ? css.lineAbove : '',
                  lineBelow ? css.lineBelow : '',
                ]
                  .filter(Boolean)
                  .join(' ')
                return (
                  <div
                    className={rowClass}
                    data-seat-order-item={item}
                    data-seat-order-dragging={dragging ? '' : undefined}
                    key={item}
                  >
                    <button
                      type="button"
                      className={css.handle}
                      data-seat-order-handle=""
                      aria-label={t('card.dragHandle', { name })}
                      disabled={!editable}
                      onPointerDown={(event) => startDrag(event, index)}
                      onPointerMove={moveDrag}
                      onPointerUp={endDrag}
                      onPointerCancel={endDrag}
                      onKeyDown={(event) => onHandleKeyDown(event, index)}
                    >
                      <IconDragHandleOutlineRegular size={16} />
                    </button>
                    <Icon size={16} className={css.icon} />
                    <span className={css.name} data-seat-order-name="">
                      {name}
                    </span>
                    <span className={css.position} data-seat-order-position="">
                      {dragging && drag !== null
                        ? t('card.dragging', { index: drag.over + 1 })
                        : t('card.position', { index: index + 1 })}
                    </span>
                  </div>
                )
              })}
            </div>
          </div>
          <div className={css.field} data-seat-team-card="">
            <div className={css.head}>
              <span className={css.label}>{t('card.defaultTeam')}</span>
              {state.teamOverridden && !state.teamReset && (
                <span className={css.badges}>
                  <Tag tone="neutral">{t('card.overridden')}</Tag>
                  <button
                    type="button"
                    className={css.reset}
                    data-seat-team-reset=""
                    disabled={!editable}
                    onClick={() => void model.resetTeam()}
                  >
                    {t('card.reset')}
                  </button>
                </span>
              )}
            </div>
            <div className={css.control} data-seat-team-enabled={state.team ? 'true' : 'false'}>
              <Switch
                checked={state.team}
                label={t('card.defaultTeam')}
                disabled={!editable}
                onChange={model.setTeam}
              />
            </div>
            <p className={css.hint}>{t('card.defaultTeamHint')}</p>
          </div>
        </div>
      </SettingsForm>
    </div>
  )
}
