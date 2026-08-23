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

  async function pollOnce(deviceCode: string, clientId: string): Promise<'done' | 'retry'> {
    const body = (await postForm(TOKEN_URL, {
      client_id: clientId,
      device_code: deviceCode,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    })) as Record<string, string>
    if (typeof body.access_token === 'string') {
      token = { accessToken: body.access_token, scope: body.scope ?? '' }
      state = { state: 'success', token }
      return 'done'
    }
    if (body.error === 'slow_down') {
      if (handle !== null) handle.interval = Number(body.interval) || handle.interval + 5
      return 'retry'
    }
    if (body.error === 'authorization_pending') return 'retry'
    state = { state: 'failed', error: body.error ?? 'unknown error' }
    return 'done'
  }

  function schedule(deviceCode: string, clientId: string): void {
    if (handle === null || handle.timer !== undefined) return
    const tick = (): void => {
      handle!.timer = undefined
      if (Date.now() >= handle!.deadline) {
        state = { state: 'failed', error: 'expired_token' }
        return
      }
      void pollOnce(deviceCode, clientId).then((r) => {
        if (r === 'done') return
        // cancelLogin 竞态保护：轮询挂起期间 handle 可能已被置 null，恢复后直接退出
        if (handle === null) return
        handle.timer = setTimeout(tick, handle.interval * 1000)
      })
    }
    // 首次轮询立即触发（interval=0），之后每次 tick 按 interval 链式调度
    handle.timer = setTimeout(tick, 0)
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
