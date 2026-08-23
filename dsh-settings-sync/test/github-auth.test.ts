import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createGitHubAuth } from '../src/github-auth.js'
import type { AuthFetch } from '../src/github-auth.js'

/** 内存 fetch：按顺序响应队列；url 与请求 body 记录用于断言；deferred 响应挂起等待手动 resolve。 */
function mockFetch(responses: { url?: string; body?: unknown; deferred?: boolean }[]): {
  fetch: AuthFetch
  calls: string[]
  bodies: Record<string, string>[]
  resolve: (index: number, text: string) => void
} {
  const calls: string[] = []
  const bodies: Record<string, string>[] = []
  const pendings: ((text: string) => void)[] = []
  let i = 0
  const fetch: AuthFetch = async (url, init) => {
    calls.push(url)
    bodies.push(JSON.parse(init.body) as Record<string, string>)
    const next = responses[Math.min(i, responses.length - 1)]
    i += 1
    if (next.url !== undefined && next.url !== url) throw new Error(`unexpected url: ${url}`)
    if (next.deferred) {
      return new Promise((resolve) => {
        pendings.push((text) => resolve({ status: 200, text: async () => text }))
      })
    }
    const text = typeof next.body === 'string' ? next.body : JSON.stringify(next.body)
    return { status: 200, text: async () => text }
  }
  const resolve = (index: number, text: string): void => {
    pendings[index]?.(text)
  }
  return { fetch, calls, bodies, resolve }
}
const CODE_BODY = {
  device_code: 'dc',
  user_code: 'UC-123',
  verification_uri: 'https://github.com/login/device',
  expires_in: 900,
  interval: 5,
}

describe('createGitHubAuth', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('startLogin 发起 device/code 并返回设备码', async () => {
    const { fetch, calls } = mockFetch([
      { url: 'https://github.com/login/device/code', body: CODE_BODY },
    ])
    const auth = createGitHubAuth(fetch)
    const r = await auth.startLogin('cid')
    expect(r).toEqual({
      deviceCode: 'dc',
      userCode: 'UC-123',
      verificationUri: 'https://github.com/login/device',
      expiresIn: 900,
      interval: 5,
    })
    expect(calls[0]).toBe('https://github.com/login/device/code')
    expect(auth.loginStatus()).toEqual({ state: 'pending' })
    auth.cancelLogin()
  })
  it('轮询成功 → success 且 token 可读', async () => {
    const { fetch, calls, bodies } = mockFetch([
      { url: 'https://github.com/login/device/code', body: CODE_BODY },
      {
        url: 'https://github.com/login/oauth/access_token',
        body: { error: 'authorization_pending' },
      },
      {
        url: 'https://github.com/login/oauth/access_token',
        body: { access_token: 'tok123', scope: 'gist', token_type: 'bearer' },
      },
    ])
    const auth = createGitHubAuth(fetch)
    await auth.startLogin('cid')
    await vi.advanceTimersByTimeAsync(5000)
    expect(auth.loginStatus()).toEqual({
      state: 'success',
      token: { accessToken: 'tok123', scope: 'gist' },
    })
    expect(auth.getToken()).toEqual({ accessToken: 'tok123', scope: 'gist' })
    // 轮询请求必须携带注册的 client_id（GitHub 校验，缺失返回 400 invalid_client）
    const pollBodies = bodies.filter(
      (_, idx) => calls[idx] === 'https://github.com/login/oauth/access_token',
    )
    expect(pollBodies.length).toBeGreaterThan(0)
    for (const b of pollBodies) expect(b.client_id).toBe('cid')
  })
  it('cancelLogin 后不再轮询（advance 不抛错且保持 pending）', async () => {
    const { fetch, calls } = mockFetch([
      { url: 'https://github.com/login/device/code', body: CODE_BODY },
      {
        url: 'https://github.com/login/oauth/access_token',
        body: { error: 'authorization_pending' },
      },
    ])
    const auth = createGitHubAuth(fetch)
    await auth.startLogin('cid')
    auth.cancelLogin()
    await vi.advanceTimersByTimeAsync(30000)
    expect(auth.loginStatus()).toEqual({ state: 'pending' })
    expect(calls.filter((u) => u === 'https://github.com/login/oauth/access_token')).toHaveLength(0)
  })
  it('startLogin 重入：旧流轮询挂起期间替换后，旧链不续排、不污染新流', async () => {
    const { fetch, calls, bodies, resolve } = mockFetch([
      { url: 'https://github.com/login/device/code', body: CODE_BODY },
      { url: 'https://github.com/login/oauth/access_token', deferred: true },
      {
        url: 'https://github.com/login/device/code',
        body: { ...CODE_BODY, device_code: 'dc2' },
      },
      { url: 'https://github.com/login/oauth/access_token', deferred: true },
    ])
    const auth = createGitHubAuth(fetch)
    await auth.startLogin('cid')
    await vi.advanceTimersByTimeAsync(1) // 旧流 tick 触发并挂起在 await 中
    await auth.startLogin('cid2') // 重入替换流
    await vi.advanceTimersByTimeAsync(1) // 新流 tick 触发并挂起
    resolve(0, JSON.stringify({ error: 'authorization_pending' })) // 旧流响应到达
    await vi.advanceTimersByTimeAsync(30000)
    // 旧链不得续排：access_token 轮询序列只含旧流一次 + 新流一次（无第三次旧链续排）
    const pollBodies = bodies.filter(
      (_, idx) => calls[idx] === 'https://github.com/login/oauth/access_token',
    )
    expect(pollBodies.map((b) => b.device_code)).toEqual(['dc', 'dc2'])
    expect(auth.loginStatus()).toEqual({ state: 'pending' })
  })
  it('cancelLogin 在轮询挂起期间生效：tick 恢复后不续排、不抛错、保持 pending', async () => {
    const { fetch, calls, resolve } = mockFetch([
      { url: 'https://github.com/login/device/code', body: CODE_BODY },
      { url: 'https://github.com/login/oauth/access_token', deferred: true },
    ])
    const auth = createGitHubAuth(fetch)
    await auth.startLogin('cid')
    await vi.advanceTimersByTimeAsync(1) // t=0 tick 触发并挂起在 await pollOnce
    auth.cancelLogin()
    resolve(0, JSON.stringify({ error: 'authorization_pending' }))
    await vi.advanceTimersByTimeAsync(30000)
    expect(auth.loginStatus()).toEqual({ state: 'pending' })
    expect(calls.filter((u) => u === 'https://github.com/login/oauth/access_token')).toHaveLength(1)
  })
  it('轮询响应非 JSON（如 HTML 错误页）→ failed 而非挂起', async () => {
    const { fetch } = mockFetch([
      { url: 'https://github.com/login/device/code', body: CODE_BODY },
      { url: 'https://github.com/login/oauth/access_token', body: '<html>oops</html>' },
    ])
    const auth = createGitHubAuth(fetch)
    await auth.startLogin('cid')
    await vi.advanceTimersByTimeAsync(1000)
    expect(auth.loginStatus()).toEqual({ state: 'failed', error: 'network error' })
  })
  it('slow_down → 按响应 interval 延后重试', async () => {
    const { fetch } = mockFetch([
      { url: 'https://github.com/login/device/code', body: CODE_BODY },
      {
        url: 'https://github.com/login/oauth/access_token',
        body: { error: 'slow_down', interval: 10 },
      },
      {
        url: 'https://github.com/login/oauth/access_token',
        body: { access_token: 't', scope: 'gist' },
      },
    ])
    const auth = createGitHubAuth(fetch)
    await auth.startLogin('cid')
    await vi.advanceTimersByTimeAsync(9999)
    expect(auth.loginStatus()).toEqual({ state: 'pending' })
    await vi.advanceTimersByTimeAsync(1)
    expect(auth.loginStatus()).toEqual({
      state: 'success',
      token: { accessToken: 't', scope: 'gist' },
    })
  })
  it('access_denied → failed', async () => {
    const { fetch } = mockFetch([
      { url: 'https://github.com/login/device/code', body: CODE_BODY },
      { url: 'https://github.com/login/oauth/access_token', body: { error: 'access_denied' } },
    ])
    const auth = createGitHubAuth(fetch)
    await auth.startLogin('cid')
    await vi.advanceTimersByTimeAsync(5000)
    expect(auth.loginStatus().state).toBe('failed')
  })
  it('expired_token → failed', async () => {
    const { fetch } = mockFetch([
      { url: 'https://github.com/login/device/code', body: CODE_BODY },
      { url: 'https://github.com/login/oauth/access_token', body: { error: 'expired_token' } },
    ])
    const auth = createGitHubAuth(fetch)
    await auth.startLogin('cid')
    await vi.advanceTimersByTimeAsync(5000)
    expect(auth.loginStatus().state).toBe('failed')
  })
  it('超时（expires_in 到点仍未授权）→ failed', async () => {
    const { fetch } = mockFetch([
      {
        url: 'https://github.com/login/device/code',
        body: { ...CODE_BODY, expires_in: 20, interval: 10 },
      },
      {
        url: 'https://github.com/login/oauth/access_token',
        body: { error: 'authorization_pending' },
      },
    ])
    const auth = createGitHubAuth(fetch)
    await auth.startLogin('cid')
    await vi.advanceTimersByTimeAsync(30000)
    expect(auth.loginStatus().state).toBe('failed')
  })
  it('setToken/getToken 恢复会话', () => {
    const { fetch } = mockFetch([])
    const auth = createGitHubAuth(fetch)
    expect(auth.getToken()).toBeNull()
    auth.setToken({ accessToken: 'restored', scope: 'gist' })
    expect(auth.getToken()).toEqual({ accessToken: 'restored', scope: 'gist' })
  })
})
