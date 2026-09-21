import { useEffect, useRef } from 'react'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import {
  createSessionWindowController,
  type SessionFaceLike,
  type SessionWindowController,
} from './window-controller.js'
import { createFoldAnchorGuard } from './scroll-anchor.js'
import type { FoldSettings } from './settings.js'

/** 注入面由 index.ts 在 apply 时构造并闭包传入（不走 slot inject，避免依赖槽位的注入契约）。 */
export interface SessionProbeFace {
  sessions: { binding(id: SessionId): { session: unknown } | undefined }
  settings(): FoldSettings
  log?(message: string, detail?: unknown): void
}

export interface SessionProbeProps {
  /** 会话级标准 props：当前显示的会话身份（官方 SessionStandardProps）。 */
  sessionId: SessionId
}

/**
 * 会话窗口探针：挂在会话级**列表**槽位（`conversation.session.header.utilities`）上的
 * 空组件。它唯一的作用是拿到"当前显示的会话"身份与生命周期（官方 SessionStandardProps
 * 提供 `sessionId`），为这个会话挂上窗口控制器；渲染 null，不产生任何 UI。
 *
 * 工厂形式：`index.ts` 是 .ts（无 JSX），由这里建立闭包并把注入面绑进组件。
 */
export function createSessionProbe(face: SessionProbeFace) {
  return function SessionProbe({ sessionId }: SessionProbeProps): null {
    const controllerRef = useRef<SessionWindowController | null>(null)
    useEffect(() => {
      // 日志带会话身份：多会话并存时才能判断"这些动作属于哪个会话"
      const sessionTag = String(sessionId)
        .replace(/^session-/, '')
        .slice(0, 8)
      const controller = createSessionWindowController({
        sessionId,
        root: document,
        settings: () => face.settings(),
        session: (): SessionFaceLike | undefined => {
          const binding = face.sessions.binding(sessionId)
          return binding?.session as SessionFaceLike | undefined
        },
        log: (message, detail) => face.log?.(sessionTag + ' ' + message, detail),
      })
      controllerRef.current = controller
      controller.start()
      // 折叠锚定守卫：本地 fold-gate 补丁移除了官方的"历史未加载完就不折叠"门控，
      // 这里补上那条门控保护的滚动稳定性——布局变化时钉住"视口顶部那一行"。
      const guard = createFoldAnchorGuard({
        root: document,
        enabled: () => face.settings().anchorGuard,
        log: (message, detail) => face.log?.(sessionTag + ' ' + message, detail),
      })
      guard.start()
      return () => {
        controllerRef.current = null
        controller.dispose()
        guard.dispose()
      }
    }, [sessionId])
    return null
  }
}
