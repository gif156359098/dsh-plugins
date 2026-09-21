import { useEffect, useRef } from 'react'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import {
  createSessionWindowController,
  type SessionFaceLike,
  type SessionWindowController,
} from './window-controller.js'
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
      const controller = createSessionWindowController({
        sessionId,
        root: document,
        settings: () => face.settings(),
        session: (): SessionFaceLike | undefined => {
          const binding = face.sessions.binding(sessionId)
          return binding?.session as SessionFaceLike | undefined
        },
        // 日志带会话身份：多会话并存时才能判断"这些动作属于哪个会话"
        log: (message, detail) =>
          face.log?.(
            String(sessionId)
              .replace(/^session-/, '')
              .slice(0, 8) +
              ' ' +
              message,
            detail,
          ),
      })
      controllerRef.current = controller
      controller.start()
      return () => {
        controllerRef.current = null
        controller.dispose()
      }
    }, [sessionId])
    return null
  }
}
