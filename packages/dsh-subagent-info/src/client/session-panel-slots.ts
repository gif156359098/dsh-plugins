/**
 * 0.2.3 才引入的「会话面板」槽位组在本仓库 0.2.2-rc.5 类型基线里的补声明。
 *
 * 官方自 0.2.3-alpha.1 起新增 @deepseek-ai/dsh-client-ui-session-panel，把
 * conversation.session.panel.* 这一组槽位一并发布；本仓库的官方依赖基线仍是 0.2.2-rc.5
 * （整仓库统一升级有单独的迁移成本），而 registry 上没有该包的 0.2.2 版本，因此这里按官方
 * 0.2.3-alpha.3 的声明逐字补上本插件实际用到的三条，运行时由宿主提供真实实现。
 */
import type { StateDotState } from '@deepseek-ai/dsh-client-ui-primitives'

/** 悬停卡的内容：标题、补充说明行、状态点与两项指标。 */
export interface PanelDetailsProps {
  title?: string
  lines?: readonly string[]
  status?: { state: StateDotState; label: string }
  facts?: readonly { kind: 'tokens' | 'duration'; label: string }[]
}

/** 列表底部的折叠控制行。 */
export interface PanelFoldProps {
  expanded: boolean
  label: string
  name: string
  onToggle: () => void
}

/** section 的 owner 值：所在面板的呈现形态与关闭浮层的能力。 */
export interface SessionPanelSectionOwnerProps {
  presentation?: 'docked' | 'overlay'
  dismissOverlay: () => void
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap {
    /** 会话面板里的一节：按 id 分派，同一 id 内 priority 最低者渲染。 */
    'conversation.session.panel.section': {
      kind: 'list'
      scope: 'session'
      owner: SessionPanelSectionOwnerProps
    }
  }
  interface SlotFactoryMap {
    /** 目录行的悬停卡；官方面板按调用参数渲染。 */
    'conversation.session.panel.details': {
      scope: 'root'
      props: PanelDetailsProps
    }
    /** 列表底部的折叠控制行。 */
    'conversation.session.panel.fold': {
      scope: 'root'
      props: PanelFoldProps
    }
  }
}
