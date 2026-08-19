import { memo, useState, useSyncExternalStore } from "react"
import type { ChangeEvent } from "react"
import type { CardModel } from "./card-model"

export interface UsageCardProps {
  t: (key: string) => string
  model: CardModel
}

// memo：props（t/model）恒稳定 → 数据刷新时完全不重渲染
// 与仪表盘其余区块隔离：设置面板的展开/编辑状态只由自身 state 与 model 驱动
export const UsageCard = memo(function UsageCard(props: UsageCardProps): JSX.Element {
  const { t, model } = props
  const [open, setOpen] = useState(false)
  const snap = useSyncExternalStore(
    (l) => model.subscribe(l),
    () => model.getSnapshot(),
  )
  return (
    <li className={"ust-card" + (open ? " ust-cardOpen" : "")}>
      <button
        type="button"
        className="ust-cardHead"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span className="ust-cardTitle">
          <span className="ust-cardName">{t("usage-stats.card.title")}</span>
          <span className="ust-cardDesc">{t("usage-stats.card.description")}</span>
        </span>
        {snap.dirty && <span className="ust-unsaved">{t("usage-stats.unsaved")}</span>}
        <svg className="ust-cardChevron" width={14} height={14} viewBox="0 0 14 14" aria-hidden="true">
          <path d="M11.8486 5.5L7.42429 9.92429C7.18997 10.1586 6.81003 10.1586 6.57571 9.92429L2.15142 5.5" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" />
        </svg>
      </button>
      {open && (
        <div className="ust-cardBody">
          {snap.loadFailed && (
            <div className="ust-field">
              <span className="ust-error">{t("usage-stats.configLoadFailed")}</span>
              <button type="button" className="ust-reset" onClick={() => model.retry()}>{t("usage-stats.error.retry")}</button>
            </div>
          )}
          <div className="ust-field">
            <label className="ust-checkRow">
              <input type="checkbox" checked={snap.enabled} onChange={(e: ChangeEvent<HTMLInputElement>) => model.setEnabled(e.target.checked)} />
              <span className="ust-checkLabel">{t("usage-stats.enabled")}</span>
            </label>
          </div>
          <div className="ust-field">
            <label className="ust-checkRow">
              <input type="checkbox" checked={snap.sidebarCost} onChange={(e: ChangeEvent<HTMLInputElement>) => model.setSidebarCost(e.target.checked)} />
              <span className="ust-checkLabel">{t("usage-stats.card.sidebarCost")}</span>
            </label>
            <span className="ust-hint">{t("usage-stats.card.sidebarCostHint")}</span>
          </div>
          <div className="ust-field">
            <div className="ust-labelRow">
              <label className="ust-label">{t("usage-stats.peakWindows")}</label>
              <button type="button" className="ust-reset" onClick={() => model.resetWindows()}>{t("usage-stats.reset")}</button>
            </div>
            <input
              className={"ust-input" + (snap.windowsInvalid ? " ust-inputInvalid" : "")}
              value={snap.windowsText}
              onChange={(e: ChangeEvent<HTMLInputElement>) => model.setWindowsText(e.target.value)}
            />
            <span className="ust-hint">{t("usage-stats.peakWindowsHint")}</span>
          </div>
          <div className="ust-field">
            <div className="ust-labelRow">
              <label className="ust-label">{t("usage-stats.prices")}</label>
              <button type="button" className="ust-reset" onClick={() => model.resetPrices()}>{t("usage-stats.reset")}</button>
            </div>
            <textarea
              className={"ust-textarea" + (snap.pricesInvalid ? " ust-inputInvalid" : "")}
              value={snap.pricesText}
              onChange={(e: ChangeEvent<HTMLTextAreaElement>) => model.setPricesText(e.target.value)}
              spellCheck={false}
            />
            <span className="ust-hint">{t("usage-stats.pricesHint")}</span>
          </div>
          <div className="ust-field">
            <div className="ust-labelRow">
              <label className="ust-label">{t("usage-stats.retention")}</label>
              <button type="button" className="ust-reset" onClick={() => model.resetRetention()}>{t("usage-stats.reset")}</button>
            </div>
            <input
              type="number"
              className={"ust-input" + (snap.retentionInvalid ? " ust-inputInvalid" : "")}
              value={snap.retentionText}
              onChange={(e: ChangeEvent<HTMLInputElement>) => model.setRetentionText(e.target.value)}
            />
            <span className="ust-hint">{t("usage-stats.retentionHint")}</span>
          </div>
          <div className="ust-field">
            <div className="ust-labelRow">
              <label className="ust-label">{t("usage-stats.refreshSeconds")}</label>
              <button type="button" className="ust-reset" onClick={() => model.resetRefresh()}>{t("usage-stats.reset")}</button>
            </div>
            <input
              type="number"
              className={"ust-input" + (snap.refreshInvalid ? " ust-inputInvalid" : "")}
              value={snap.refreshText}
              onChange={(e: ChangeEvent<HTMLInputElement>) => model.setRefreshText(e.target.value)}
            />
            <span className="ust-hint">{t("usage-stats.refreshHint")}</span>
          </div>
          {snap.failed && <div className="ust-error">{t("usage-stats.saveFailed")}</div>}
          <div className="ust-cardFooter">
            <button type="button" className="ust-discard" disabled={!snap.dirty} onClick={() => model.discard()}>{t("usage-stats.discard")}</button>
            <button
              type="button"
              className="ust-save"
              disabled={!snap.dirty || snap.saving || !snap.ready}
              onClick={() => void model.save()}
            >
              {snap.saving ? t("usage-stats.saving") : t("usage-stats.save")}
            </button>
          </div>
        </div>
      )}
    </li>
  )
})
