import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createGitHubAuth } from '../src/github-auth.js'
import type { AuthFetch } from '../src/github-auth.js'

/** 内存 fetch：按顺序响应队列；url 记录用于断言。 */
function mockFetch(responses: { url?: string; body: unknown }[]): {
  fetch: AuthFetch
  calls: string[]
} {
  const calls: string[] = []
  let i = 0
  const fetch: AuthFetch = async (url) => {
    calls.push(url)
    const next = responses[Math.min(i, responses.length - 1)]
    i += 1
    if (next.url !== undefined && next.url !== url) throw new Error(`unexpected url: ${url}`)
    return { status: 200, text: async () => JSON.stringify(next.body) }
  }
  return { fetch, calls }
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
    const { fetch } = mockFetch([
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
