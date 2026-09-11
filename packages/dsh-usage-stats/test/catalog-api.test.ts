import { afterEach, expect, it, vi } from 'vitest'
import { catalogApi } from '../src/client/catalog-api'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('解析 ok 包络并缓存 30 秒', async () => {
  const value = { providers: [{ id: 'uino', name: 'UINO', models: [] }] }
  const fetchMock = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(new Response(JSON.stringify({ ok: true, value }), { status: 200 }))
  const api = catalogApi()
  expect(await api.get()).toEqual(value)
  expect(await api.get()).toEqual(value)
  expect(fetchMock).toHaveBeenCalledTimes(1)
})

it('失败返回 null 而不是抛错', async () => {
  // 缓存是模块级 30s TTL：把系统时间推过 TTL，避免命中上一条用例写入的缓存
  vi.useFakeTimers({ now: Date.now() + 60_000 })
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'))
  expect(await catalogApi().get()).toBeNull()
})
