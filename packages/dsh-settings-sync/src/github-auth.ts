export interface DeviceCodeResponse {
  deviceCode: string
  userCode: string
  verificationUri: string
  expiresIn: number
  interval: number
}

export interface AuthToken {
  accessToken: string
  scope: string
}

export type LoginState =
  { state: 'pending' } | { state: 'success'; token: AuthToken } | { state: 'failed'; error: string }

export type AuthFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<{ status: number; text: () => Promise<string> }>

const DEVICE_CODE_URL = 'https://github.com/login/device/code'
const TOKEN_URL = 'https://github.com/login/oauth/access_token'

interface PollHandle {
  timer: ReturnType<typeof setTimeout> | undefined
  interval: number
  deadline: number
}

/**
 * GitHub OAuth Device Flow（public client，无需 client_secret）：
 * 发起 device/code → 后台按 interval 轮询 access_token（slow_down 延长）。
 */
export function createGitHubAuth(fetchImpl: AuthFetch) {
  let token: AuthToken | null = null
  let handle: PollHandle | null = null
  let state: LoginState = { state: 'pending' }

  async function postForm(url: string, body: Record<string, string>): Promise<unknown> {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body),
    })
    return JSON.parse(await res.text())
  }

  async function pollOnce(
    deviceCode: string,
    clientId: string,
    h: PollHandle,
  ): Promise<'done' | 'retry'> {
    const body = (await postForm(TOKEN_URL, {
      client_id: clientId,
      device_code: deviceCode,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    })) as Record<string, string>
    // 流身份校验：cancelLogin（null）或 startLogin 重入（新 handle）后，旧流结果作废
    if (handle !== h) return 'done'
    if (typeof body.access_token === 'string') {
      token = { accessToken: body.access_token, scope: body.scope ?? '' }
      state = { state: 'success', token }
      return 'done'
    }
    if (body.error === 'slow_down') {
      h.interval = Number(body.interval) || h.interval + 5
      return 'retry'
    }
    if (body.error === 'authorization_pending') return 'retry'
    state = { state: 'failed', error: body.error ?? 'unknown error' }
    return 'done'
  }

  function schedule(deviceCode: string, clientId: string): void {
    if (handle === null || handle.timer !== undefined) return
    const h = handle
    const tick = (): void => {
      // 流身份校验：cancelLogin 或 startLogin 重入后，本 tick 作废
      if (handle !== h) return
      h.timer = undefined
      if (Date.now() >= h.deadline) {
        state = { state: 'failed', error: 'expired_token' }
        return
      }
      void pollOnce(deviceCode, clientId, h)
        .then((r) => {
          if (handle !== h) return
          if (r === 'done') return
          h.timer = setTimeout(tick, h.interval * 1000)
        })
        .catch(() => {
          // 网络错误 / 非 JSON 响应：身份有效时置 failed，避免轮询链静默死亡
          if (handle !== h) return
          state = { state: 'failed', error: 'network error' }
        })
    }
    // 首次轮询立即触发（interval=0），之后每次 tick 按 interval 链式调度
    h.timer = setTimeout(tick, 0)
  }

  return {
    /** 发起登录并启动后台轮询；同一时刻只允许一个登录流。 */
    async startLogin(clientId: string): Promise<DeviceCodeResponse> {
      if (handle !== null && handle.timer !== undefined) clearTimeout(handle.timer)
      handle = null
      const body = (await postForm(DEVICE_CODE_URL, {
        client_id: clientId,
        scope: 'gist',
      })) as Record<string, string>
      handle = {
        timer: undefined,
        interval: Number(body.interval) || 5,
        deadline: Date.now() + (Number(body.expires_in) || 900) * 1000,
      }
      state = { state: 'pending' }
      schedule(body.device_code, clientId)
      return {
        deviceCode: body.device_code,
        userCode: body.user_code,
        verificationUri: body.verification_uri,
        expiresIn: Number(body.expires_in) || 900,
        interval: handle.interval,
      }
    },
    loginStatus: (): LoginState => state,
    cancelLogin(): void {
      if (handle !== null && handle.timer !== undefined) clearTimeout(handle.timer)
      handle = null
    },
    setToken(value: AuthToken | null): void {
      token = value
      state = value === null ? { state: 'pending' } : { state: 'success', token: value }
    },
    getToken: (): AuthToken | null => token,
  }
}
