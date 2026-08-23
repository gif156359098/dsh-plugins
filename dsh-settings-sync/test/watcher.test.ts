import * as fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createWatcher } from '../src/watcher.js'

// 只 mock fs.watch 以验证 error 监听器注册，其余 fs API 保留真实实现；
// mock 默认实现即真实 watch，不影响其他用例的行为。
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  return { ...actual, watch: vi.fn(actual.watch) }
})

let dirs: string[] = []
function tmpDir() {
  const d = fs.mkdtempSync(join(tmpdir(), 'dss-watch-'))
  dirs.push(d)
  return d
}
afterEach(() => {
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true })
  dirs = []
})

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

describe('createWatcher', () => {
  it('目录内文件变更 → debounce 后触发 onChange（多次写入只触发一次）', async () => {
    const dir = tmpDir()
    const onChange = vi.fn()
    const watcher = createWatcher({ dirs: [dir], debounceMs: 200, onChange, onError: () => {} })
    watcher.start()
    fs.writeFileSync(join(dir, 'a.txt'), '1')
    fs.writeFileSync(join(dir, 'a.txt'), '2')
    await sleep(120)
    expect(onChange).not.toHaveBeenCalled()
    await sleep(150)
    expect(onChange).toHaveBeenCalledTimes(1)
    watcher.stop()
  })
  it('孙级文件变更（plugins/a/config.json 内容修改）→ debounce 后触发 onChange', async () => {
    const dir = tmpDir()
    const sub = join(dir, 'plugins', 'a')
    fs.mkdirSync(sub, { recursive: true })
    const cfg = join(sub, 'config.json')
    fs.writeFileSync(cfg, '{"a":1}')
    const onChange = vi.fn()
    const watcher = createWatcher({ dirs: [dir], debounceMs: 200, onChange, onError: () => {} })
    watcher.start()
    fs.writeFileSync(cfg, '{"a":2}')
    await sleep(700)
    expect(onChange).toHaveBeenCalled()
    watcher.stop()
  })
  it('stop 后不再触发', async () => {
    const dir = tmpDir()
    const onChange = vi.fn()
    const watcher = createWatcher({ dirs: [dir], debounceMs: 200, onChange, onError: () => {} })
    watcher.start()
    watcher.stop()
    fs.writeFileSync(join(dir, 'a.txt'), '1')
    await sleep(500)
    expect(onChange).not.toHaveBeenCalled()
  })
  it('不存在的目录 → onError 且不崩溃', async () => {
    const onError = vi.fn()
    const watcher = createWatcher({ dirs: [join(tmpDir(), 'nope')], onChange: () => {}, onError })
    watcher.start()
    expect(onError).toHaveBeenCalled()
    watcher.stop()
  })
  it('每个 watcher 注册 error 监听器（目录被删/权限变化 → onError，不崩 host）', () => {
    const dir = tmpDir()
    const onError = vi.fn()
    const errorHandlers: Array<(err?: unknown) => void> = []
    const fakeWatcher = {
      on(event: string, cb: (err?: unknown) => void) {
        if (event === 'error') errorHandlers.push(cb)
        return this
      },
      close(): void {},
    }
    const watchMock = vi.mocked(fs.watch)
    watchMock.mockClear()
    watchMock.mockImplementation((() => fakeWatcher) as never)
    try {
      const watcher = createWatcher({ dirs: [dir], onChange: () => {}, onError })
      watcher.start()
      expect(watchMock).toHaveBeenCalledTimes(1)
      expect(errorHandlers).toHaveLength(1)
      // 模拟运行中目录被删除：FSWatcher emit 'error'，必须路由到 onError 而非 uncaughtException
      errorHandlers[0]?.(new Error('ENOENT: dir removed'))
      expect(onError).toHaveBeenCalledTimes(1)
      watcher.stop()
    } finally {
      watchMock.mockRestore()
    }
  })
})
