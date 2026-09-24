/**
 * 会话行「...」菜单的「AI 重命名」项。
 *
 * 走官方正式扩展点 `sidebar.workspaces.session.menu.item`（list slot；官方自带项
 * pin 100 / rename 200 / fork 300 / archive 400）。本项 order 250 —— 紧跟官方
 * 「重命名」之后：两者同属「改标题」一类交互，放一起用户不必在菜单两端找同一件事。
 *
 * 组件形态逐字对齐官方 ForkSession.tsx / RenameSession.tsx：
 * - `MenuItemButton`（ui-primitives）自带官方菜单行的 markup、类名、键盘遍历与
 *   选后焦点返回，因此本插件不再镜像 Menu.module.css，也不再手写内联 SVG；
 * - 关闭菜单是 entry 自己的责任（官方契约 "Closing the menu stays the owner's
 *   decision"）——先 setMenuOpen(false) 再触发动作，取代旧 DOM 注入方案的
 *   dispatchEvent(Escape)。
 */
import { IconListPenOutlineRegular, MenuItemButton } from '@deepseek-ai/dsh-client-ui-primitives'
import type {
  HostObservable,
  InjectFace,
  PropsLocale,
  PropsRuntime,
} from '@deepseek-ai/dsh-client-ui-slots'
// 类型级：NS 只用于 PropsLocale 的类型实参（typeof NS），运行时不加载。
import type { NS } from './locales.js'

/**
 * 会话列表投影的最小面。真实运行面是 dsh-api-session-controller 的
 * `ISessions['list']`，但本包 host 侧 import '@deepseek-ai/dsh-session' 会把其旧 host 面
 * `Context.sessions: SessionStore` 合并进同一 tsc 程序（同名属性在 skipLibCheck 下
 * 静默冲突且 SessionStore 胜出），故按 duck-typed 最小面书写并在 apply 处 cast。
 */
export interface SessionListStateLike {
  readonly byId: Record<string, { running?: boolean; blank?: boolean } | undefined>
}

/**
 * 本 entry 的注入面：会话状态源（响应式）+ 触发动作。
 * 用 type alias 而非 interface —— 注册表要求隐式 index signature
 * （见 ui-workspace contract/slots.ts 的 WorkspacePickerInjected 注释）。
 */
export type AiRenameInjected = {
  hooks: {
    /** 官方 client 会话投影，菜单项据此判断禁用态。 */
    sessions: HostObservable<SessionListStateLike>
  }
  /** 触发一次 AI 重命名（host 生成标题 → 官方 session.rename 落库）。 */
  rename(sessionId: string): void
}

/** 官方会话行菜单项的完整 props：owner share + 菜单开合 hook + locale 席位 + 本 entry 注入面。 */
export type AiRenameMenuItemProps = PropsRuntime<'sidebar.workspaces.session.menu.item'> &
  PropsLocale<typeof NS> &
  InjectFace<AiRenameInjected>

/**
 * 渲染一项 `role="menuitem"` 的「AI 重命名」。
 * @param props - 行标识、菜单开合 hook、会话状态 hook、重命名动作与 locale 席位。
 * @returns 官方同款菜单行。
 */
export function AiRenameMenuItem({
  sessionId,
  useMenuOpenState,
  useSessions,
  rename,
  t,
}: AiRenameMenuItemProps) {
  const [, setMenuOpen] = useMenuOpenState()
  // 运行中/空白会话没有可总结的内容（host 侧 ai-rename 对空会话回 400 empty-session）：
  // 与其让用户点了再看报错 toast，不如按官方同类项惯例置灰。
  const disabled = useSessions((state) => {
    const summary = state.byId[sessionId]
    return summary === undefined || summary.running === true || summary.blank === true
  })
  return (
    <MenuItemButton
      icon={<IconListPenOutlineRegular />}
      disabled={disabled}
      onSelect={() => {
        setMenuOpen(false)
        rename(sessionId)
      }}
    >
      {t('menu.aiRename')}
    </MenuItemButton>
  )
}
