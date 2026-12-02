/** 顶部「会话地图」面板项只画图标；标题由官方 sidebar.panellist 的 label 渲染。 */
export interface MapPanelIconProps {
  readonly size?: number
}

export function MapPanelIcon({ size = 16 }: MapPanelIconProps) {
  return (
    <span data-session-navigation="map-panel-icon" aria-hidden="true">
      <svg width={size} height={size} viewBox="0 0 16 16" fill="none">
        <rect x="2" y="2" width="5" height="5" rx="1.1" stroke="currentColor" strokeWidth="1.15" />
        <rect x="9" y="9" width="5" height="5" rx="1.1" stroke="currentColor" strokeWidth="1.15" />
        <path
          d="M7 4.5h2.5A1.5 1.5 0 0 1 11 6v3"
          stroke="currentColor"
          strokeWidth="1.15"
          strokeLinecap="round"
        />
        <path
          d="M4.5 7v3A1.5 1.5 0 0 0 6 11.5h3"
          stroke="currentColor"
          strokeWidth="1.15"
          strokeLinecap="round"
        />
      </svg>
    </span>
  )
}
