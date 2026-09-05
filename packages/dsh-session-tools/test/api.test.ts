import { describe, it, expect } from 'vitest'
import { createSessionToolsApi } from '../src/client/api.js'

/**
 * api.ts 的 json() 为私有函数、无法直接 import——本文件经
 * createSessionToolsApi(fetchMock) 黑盒覆盖其失败路径：
 * ① 非 ok + JSON message → 抛响应体 message；
 * ② ok → 返回归一化 title；
 * ③ 非 ok + 非 JSON body → 回退抛 'HTTP <status>'。
 * fetchMock 形状：(url, init) => Promise<Response>（node ≥18 有全局 Response）。
 */

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>

function httpResponse(status: number, body: string, contentType: string): Response {
  return new Response(body, { status, headers: { 'Content-Type': contentType } })
}

describe('createSessionToolsApi.aiRename', () => {
  it('非 ok：抛响应体 message（500 + {message:"boom"}）', async () => {
    const fetchMock: FetchLike = async () =>
      httpResponse(500, JSON.stringify({ message: 'boom' }), 'application/json')
    const api = createSessionToolsApi(fetchMock)
    await expect(api.aiRename('s1')).rejects.toThrow('boom')
  })

  it('ok：返回归一化 title（并校验请求形状）', async () => {
    let captured: { url: string; init?: RequestInit } | undefined
    const fetchMock: FetchLike = async (url, init) => {
      captured = { url, init }
      return httpResponse(200, JSON.stringify({ title: '新标题' }), 'application/json')
    }
    const api = createSessionToolsApi(fetchMock)
    await expect(api.aiRename('s1')).resolves.toBe('新标题')
    expect(captured?.url).toBe('/dsh-session-tools/ai-rename')
    expect(captured?.init?.method).toBe('POST')
    expect(JSON.parse(String(captured?.init?.body))).toEqual({ sessionId: 's1' })
  })

  it('非 ok 且 body 非 JSON：回退抛 HTTP <status>', async () => {
    const fetchMock: FetchLike = async () =>
      httpResponse(400, '<html>Bad Request</html>', 'text/html')
    const api = createSessionToolsApi(fetchMock)
    await expect(api.aiRename('s1')).rejects.toThrow('HTTP 400')
  })
})
