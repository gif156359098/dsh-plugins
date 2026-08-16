// model 状态机纯逻辑单测（jsdom + React 渲染可选；核心断言 model 的 get/set/快照语义）
import { describe, it, expect } from "vitest"
import { createCardModel } from "../src/client/card"

describe("createCardModel", () => {
  it("get 失败返回 null 快照", async () => {
    const model = createCardModel({
      get: async () => null,
      set: async () => true,
    })
    expect(await model.getSnapshot()).toBeNull()
  })
  it("set 成功更新快照", async () => {
    let saved: unknown = null
    const model = createCardModel({
      get: async () => null,
      set: async (cfg) => {
        saved = cfg
        return true
      },
    })
    await model.set({ a: 1 } as never)
    expect(saved).toEqual({ a: 1 })
  })
  it("getSnapshot 透传服务端配置对象", async () => {
    const cfg = { server: { autoStart: false, stopOnWindowClose: true } }
    const model = createCardModel({
      get: async () => cfg as never,
      set: async () => true,
    })
    expect(await model.getSnapshot()).toEqual(cfg)
  })
  it("set 失败返回 false", async () => {
    const model = createCardModel({
      get: async () => null,
      set: async () => false,
    })
    expect(await model.set({ a: 1 } as never)).toBe(false)
  })
})
