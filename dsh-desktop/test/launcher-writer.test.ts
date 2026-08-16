import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, rm, readFile, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  buildCommand,
  buildLauncherSnapshot,
  writeLauncherSnapshot,
  type LauncherInput,
  type LauncherSnapshot,
} from "../src/launcher-writer"

function sample(): LauncherSnapshot {
  return {
    version: 1,
    server: {
      command: ["C:\\dsh\\dsh.exe", "--profile", "web"],
      cwd: "C:/Users/tester\\projects",
      env: { DSH_HOME: "C:/Users/tester\\.dsh" },
      port: 3080,
      url: "http://127.0.0.1:3080",
    },
    options: { autoStart: true, stopOnWindowClose: false },
  }
}

// brief Step 5 原样用例把 LauncherSnapshot（嵌套 server.*）传给 buildLauncherSnapshot，
// 与 Step 3 的扁平 LauncherInput 契约不符（运行期 input.command 为 undefined，且
// typecheck 会报类型错误）。此处按契约修正：输入用扁平 LauncherInput，断言映射结果。
function sampleInput(): LauncherInput {
  return {
    command: ["C:\\dsh\\dsh.exe", "--profile", "web"],
    cwd: "C:/Users/tester\\projects",
    env: { DSH_HOME: "C:/Users/tester\\.dsh" },
    port: 3080,
    url: "http://127.0.0.1:3080",
    options: { autoStart: true, stopOnWindowClose: false },
  }
}

describe("buildCommand", () => {
  it("node + dsh 入口 + 参数", () => {
    expect(buildCommand(["C:\\node\\node.exe", "C:\\dsh\\lib\\bin.js", "--profile", "web"], "C:\\node\\node.exe"))
      .toEqual(["C:\\node\\node.exe", "C:\\dsh\\lib\\bin.js", "--profile", "web"])
  })
  it("execPath 兜底 argv[0]", () => {
    expect(buildCommand(["/usr/bin/node", "/dsh/bin.js", "--profile", "web"], "/usr/bin/node"))
      .toEqual(["/usr/bin/node", "/dsh/bin.js", "--profile", "web"])
  })
})

describe("buildLauncherSnapshot", () => {
  it("扁平输入映射为嵌套快照（深拷贝，防外部突变）", () => {
    const input = sampleInput()
    const s = buildLauncherSnapshot(input)
    expect(s).toEqual({
      version: 1,
      server: {
        command: input.command,
        cwd: input.cwd,
        env: input.env,
        port: input.port,
        url: input.url,
      },
      options: input.options,
    })
    s.server.command.push("x")
    expect(input.command).toHaveLength(3)
  })
})

describe("writeLauncherSnapshot", () => {
  let dir: string
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), "dsh-desktop-lc-")) })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

  it("首次写入 written；相同内容 skipped；变更后 written", async () => {
    const p = join(dir, "launcher.json")
    const s = sample()
    expect(await writeLauncherSnapshot(s, p)).toBe("written")
    expect(await writeLauncherSnapshot(s, p)).toBe("skipped")
    const t = await stat(p)
    const s2 = { ...s, options: { ...s.options, stopOnWindowClose: true } }
    expect(await writeLauncherSnapshot(s2, p)).toBe("written")
    const after = await stat(p)
    expect(after.mtimeMs).toBeGreaterThan(t.mtimeMs)
    const parsed = JSON.parse(await readFile(p, "utf8"))
    expect(parsed.options.stopOnWindowClose).toBe(true)
  })

  it("错误路径返回 error", async () => {
    // 错误路径用例（brief 注）：目标目录被一个同名文件占据 → mkdir 失败 → "error"
    const blocker = join(dir, "blocker")
    await writeFile(blocker, "")
    expect(await writeLauncherSnapshot(sample(), join(blocker, "launcher.json"))).toBe("error")
  })
})
