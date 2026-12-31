// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { WorkerPool } from '../src/fastsh/pool.js'
import type { FastshWorker, WorkerOptions } from '../src/fastsh/worker.js'
import { ToolError } from '../src/types.js'

function tempDir(prefix: string): string {
  return mkdtempSync(path.join(os.tmpdir(), prefix))
}

interface FakeWorker {
  options: WorkerOptions
  persistent: boolean
  callTool: ReturnType<typeof vi.fn>
  close: ReturnType<typeof vi.fn>
}

function setup(
  options: { persistent?: boolean; resolveExe?: () => Promise<string>; version?: string } = {},
) {
  const created: FakeWorker[] = []
  const persistent = { value: options.persistent ?? true }
  const createWorker = vi.fn((workerOptions: WorkerOptions): FastshWorker => {
    const worker = {
      options: workerOptions,
      persistent: workerOptions.persistent,
      callTool: vi.fn(),
      close: vi.fn(async () => {}),
    } as unknown as FakeWorker
    created.push(worker)
    return worker as unknown as FastshWorker
  })
  const pool = new WorkerPool({
    resolveExe: options.resolveExe ?? (async () => 'C:\\tools\\fastsh.exe'),
    persistent: () => persistent.value,
    ...(options.version !== undefined ? { version: () => options.version } : {}),
    createWorker,
  })
  return { pool, created, persistent, createWorker }
}

describe('WorkerPool.keyOf', () => {
  it('按根目录、沙箱模式与额外可写目录哈希隔离', () => {
    const root = tempDir('dsh-fastsh-pool-')
    const other = tempDir('dsh-fastsh-pool-')
    const extraA = tempDir('dsh-fastsh-pool-extra-')
    const extraB = tempDir('dsh-fastsh-pool-extra-')
    try {
      const base = WorkerPool.keyOf({ workspaceRoot: root, mode: 'workspace-write' })
      expect(base).toBe(
        WorkerPool.keyOf({
          workspaceRoot: root,
          mode: 'workspace-write',
          additionalWritableRoots: [],
        }),
      )
      expect(base).not.toBe(WorkerPool.keyOf({ workspaceRoot: root, mode: 'read-only' }))
      expect(base).not.toBe(
        WorkerPool.keyOf({
          workspaceRoot: root,
          mode: 'workspace-write',
          additionalWritableRoots: [extraA],
        }),
      )
      const ab = WorkerPool.keyOf({
        workspaceRoot: root,
        mode: 'workspace-write',
        additionalWritableRoots: [extraA, extraB],
      })
      const ba = WorkerPool.keyOf({
        workspaceRoot: root,
        mode: 'workspace-write',
        additionalWritableRoots: [extraB, extraA],
      })
      expect(ab).toBe(ba)
      expect(base).not.toBe(WorkerPool.keyOf({ workspaceRoot: other, mode: 'workspace-write' }))
      // key 里不暴露原始路径（只含小写根目录与 16 位哈希）
      expect(base).toContain(path.resolve(root).toLowerCase())
      expect(base.endsWith('|workspace-write|' + 'e3b0c44298fc1c14')).toBe(true)
    } finally {
      for (const dir of [root, other, extraA, extraB]) rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('WorkerPool.acquire', () => {
  it('同 key 复用同一 worker；不同模式各自建 worker 并传入对应参数', async () => {
    const root = tempDir('dsh-fastsh-pool-')
    try {
      const { pool, created } = setup({ version: 'fastsh 2.0.1' })
      const a = await pool.acquire({ workspaceRoot: root, mode: 'workspace-write' })
      const b = await pool.acquire({ workspaceRoot: root, mode: 'workspace-write' })
      expect(a).toBe(b)
      expect(created).toHaveLength(1)
      expect(created[0].options).toEqual({
        exePath: 'C:\\tools\\fastsh.exe',
        root: path.resolve(root),
        persistent: true,
        version: 'fastsh 2.0.1',
      })
      const readOnly = await pool.acquire({ workspaceRoot: root, mode: 'read-only' })
      expect(readOnly).not.toBe(a)
      expect(created).toHaveLength(2)
      expect(created[1].options.root).toBe(path.resolve(root))
      expect(created[1].options.persistent).toBe(true)
      await pool.closeAll()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('danger-full-access 不传 --root', async () => {
    const root = tempDir('dsh-fastsh-pool-')
    try {
      const { pool, created } = setup()
      await pool.acquire({ workspaceRoot: root, mode: 'danger-full-access' })
      expect(created[0].options.root).toBeUndefined()
      expect('root' in created[0].options).toBe(false)
      await pool.closeAll()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('persistent 配置切换时关闭旧 worker 并重建', async () => {
    const root = tempDir('dsh-fastsh-pool-')
    try {
      const { pool, created, persistent } = setup({ persistent: true })
      const first = await pool.acquire({ workspaceRoot: root, mode: 'workspace-write' })
      persistent.value = false
      const second = await pool.acquire({ workspaceRoot: root, mode: 'workspace-write' })
      expect(second).not.toBe(first)
      expect((first as unknown as FakeWorker).close).toHaveBeenCalledTimes(1)
      expect(created).toHaveLength(2)
      expect(created[1].options.persistent).toBe(false)
      // 再取同一 key 复用第二个
      expect(await pool.acquire({ workspaceRoot: root, mode: 'workspace-write' })).toBe(second)
      expect(created).toHaveLength(2)
      await pool.closeAll()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('resolveExe 失败时抛错且不建 worker', async () => {
    const root = tempDir('dsh-fastsh-pool-')
    try {
      const error = new ToolError('E_WORKER_UNAVAILABLE', 'fastsh.exe was not found')
      const { pool, created } = setup({
        resolveExe: async () => {
          throw error
        },
      })
      await expect(pool.acquire({ workspaceRoot: root, mode: 'workspace-write' })).rejects.toBe(
        error,
      )
      expect(created).toHaveLength(0)
      await pool.closeAll()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('closeAll 关闭所有 worker，之后 acquire 返回 E_WORKER_UNAVAILABLE', async () => {
    const root = tempDir('dsh-fastsh-pool-')
    try {
      const { pool, created } = setup()
      await pool.acquire({ workspaceRoot: root, mode: 'workspace-write' })
      await pool.acquire({ workspaceRoot: root, mode: 'read-only' })
      await pool.closeAll()
      expect(created).toHaveLength(2)
      for (const worker of created) expect(worker.close).toHaveBeenCalledTimes(1)
      await expect(
        pool.acquire({ workspaceRoot: root, mode: 'workspace-write' }),
      ).rejects.toMatchObject({
        code: 'E_WORKER_UNAVAILABLE',
        retryable: true,
      })
      expect(created).toHaveLength(2)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('并发 acquire 同一 key 时合并 in-flight 创建，只建一个 worker', async () => {
    const root = tempDir('dsh-fastsh-pool-')
    try {
      let release!: (exe: string) => void
      const resolveExe = vi.fn(
        () =>
          new Promise<string>((resolve) => {
            release = resolve
          }),
      )
      const { pool, created } = setup({ resolveExe })
      const first = pool.acquire({ workspaceRoot: root, mode: 'workspace-write' })
      const second = pool.acquire({ workspaceRoot: root, mode: 'workspace-write' })
      await vi.waitFor(() => expect(resolveExe).toHaveBeenCalledTimes(1))
      expect(created).toHaveLength(0)
      release('C:\\tools\\fastsh.exe')
      const [a, b] = await Promise.all([first, second])
      expect(a).toBe(b)
      expect(resolveExe).toHaveBeenCalledTimes(1)
      expect(created).toHaveLength(1)
      await pool.closeAll()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('resolveExe 期间 closeAll 后关闭新建 worker 并拒绝，不写入池', async () => {
    const root = tempDir('dsh-fastsh-pool-')
    try {
      let release!: (exe: string) => void
      const resolveExe = vi.fn(
        () =>
          new Promise<string>((resolve) => {
            release = resolve
          }),
      )
      const { pool, created } = setup({ resolveExe })
      const pending = pool.acquire({ workspaceRoot: root, mode: 'workspace-write' })
      await pool.closeAll()
      release('C:\\tools\\fastsh.exe')
      await expect(pending).rejects.toMatchObject({
        code: 'E_WORKER_UNAVAILABLE',
        retryable: true,
      })
      expect(created).toHaveLength(1)
      expect(created[0].close).toHaveBeenCalledTimes(1)
      await expect(
        pool.acquire({ workspaceRoot: root, mode: 'workspace-write' }),
      ).rejects.toMatchObject({ code: 'E_WORKER_UNAVAILABLE' })
      expect(created).toHaveLength(1)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
