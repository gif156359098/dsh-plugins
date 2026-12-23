import { IconWorkspaceTreeOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'

/** 顶部「会话地图」面板项只画图标；标题由官方 sidebar.panellist 的 label 渲染。 */
export interface MapPanelIconProps {
  readonly size?: number
}

export function MapPanelIcon({ size = 16 }: MapPanelIconProps) {
  return (
    <span data-session-navigation="map-panel-icon" aria-hidden="true">
      <IconWorkspaceTreeOutlineRegular size={size} />
    </span>
  )
}
