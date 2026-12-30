import type { IncomingMessage, ServerResponse } from 'node:http'
import type { PresetInfo } from './presets.js'

/** 把回调挂到 fiber effect scope 的窄化签名（与官方 ctx.effect 一致）。 */
export type EffectScope = (callback: () => () => void, label?: string) => unknown

/** 官方 webServer 服务中本插件用到的子集。 */
export interface RouteWebServer {
  register(route: {
    kind: 'exact'
    path: string
    handler: (req: IncomingMessage, res: ServerResponse) => void
  }): () => void
}

/** 预设列表路由路径。 */
export const PRESETS_ROUTE = '/system-prompt-inject/presets'

/** 预设列表接口返回值。 */
export interface PresetListResponse {
  /** agentPresets 服务是否可用。 */
  available: boolean
  /** 预设列表。 */
  presets: PresetInfo[]
}

function sendJson(res: ServerResponse, body: unknown, status = 200): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

function sendError(res: ServerResponse, code: string, message: string, status = 200): void {
  sendJson(res, { ok: false, error: { code, message } }, status)
}

/**
 * 注册预设列表路由（GET），注销函数挂到 effect scope，fiber 卸载时自动撤销。
 * @param effect - 官方 ctx.effect 的窄化
 * @param webServer - 官方 webServer 服务
 * @param readPresets - 读取预设列表（含 available 判定）
 */
export function registerPresetRoutes(
  effect: EffectScope,
  webServer: RouteWebServer,
  readPresets: () => Promise<PresetListResponse>,
): void {
  effect(
    () =>
      webServer.register({
        kind: 'exact',
        path: PRESETS_ROUTE,
        handler: (req, res) => {
          if (req.method !== 'GET') {
            sendError(res, 'method-not-allowed', 'method not allowed', 405)
            return
          }
          void readPresets().then(
            (value) => sendJson(res, { ok: true, value }),
            (err: unknown) =>
              sendError(res, 'internal', err instanceof Error ? err.message : String(err)),
          )
        },
      }),
    `dsh-system-prompt-inject: ${PRESETS_ROUTE}`,
  )
}
