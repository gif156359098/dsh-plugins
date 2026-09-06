## 1. 依赖与类型声明

- [x] 1.1 在 `packages/dsh-input-history/package.json` devDependencies 新增 `@deepseek-ai/dsh-session-projection` 0.1.2-rc.1、`@deepseek-ai/dsh-session` 0.1.2-rc.1、`zod` ^4.4.3，根目录 `pnpm install` 更新单一 lockfile；验证 `pnpm --filter @gif156359098/dsh-input-history typecheck` 通过
- [x] 1.2 新建 `src/client/projection-types.ts`：`declare module '@deepseek-ai/dsh-session-projection/types'` 合并 `SessionProjectionMap`/`SessionProjectionStateMap`，导出 `PROJECTION_KEY = 'dshInputHistory'`、`InputHistoryEntry`（seq/time/turn/kind/text）、`InputHistoryProjection`（entries 旧→新）；验证 tsc 无报错（参照 `dsh-chat-timeline` 的 projection-types.ts）

## 2. Host 投影 fold

- [x] 2.1 新建 `src/projection.ts`：纯函数 `textOf(content)`（text 块拼接、多块换行、不截断、trim 空跳过）+ fold 处理——仅收录 `user/message` 且 `source?.kind === 'user'` 的 **append-origin** 事件（`isAppendSurfaceEvent` 排除 replace 副本）；`turn` 属主按最近 `turn/start`、首个事件前记 0；**`assistant/message` 的 surface replace 不删除任何已收录条目**（rewind 保留语义，见 design D3）；无关事件（chunk/tool/边界）返回同一 state 引用；+ `dshInputHistoryProjection` 定义（zod stateSchema/viewSchema、`init`、`apply`、`wire.view: state => state`、`stateVersion: 1`，`satisfies ProjectionDefinition<'dshInputHistory', ...>`）
- [x] 2.2 `src/index.ts`：`inject: ['sessionProjections']`，`apply(ctx)` 内用 `ctx.inject(['sessionProjections'], cb)` 异步注册（service 缺席跳过、不破坏其余行为）；验证 `pnpm build` 产物 `lib/index.js` 含注册调用
- [x] 2.3 新建 `test/projection.test.ts`：用 `SessionSeq(n)` 品牌包装构造 `SessionEvent` mock（参照 AGENTS.md alpha.4 教训），覆盖——user 收录（含 steering 同口径）、context/plugin 注入排除、append-origin 过滤（replace 副本不收录）、空文本/纯图片跳过、多 text 块换行拼接、turn 归属（含首个事件前记 0）、rewind 保留（assistant/message replace 后已收录条目不消失）、无关事件（chunk/tool）返回同一引用；验证 `pnpm --filter @gif156359098/dsh-input-history test` 在普通终端通过（DSH 沙箱内 fork/exec EPERM）
- [x] 2.4 `pnpm build && pnpm typecheck` 全绿；`pnpm --filter @gif156359098/dsh-input-history test` 通过

## 3. Client 数据面

- [x] 3.1 `src/client/history.ts` 新增 `deriveProjectionEntries(projection)` 纯函数：entries → string[]——保序（旧→新）、trim 空跳过、连续重复去重（与 `deriveEntries` 同规则）；不为空时由它取代 `buildHistoryEntries` 主路径（后者保留供降级）
- [x] 3.2 `src/client/index.ts`：新增 `currentInputHistory()`（`session.projections.faceOf(PROJECTION_KEY).getSnapshot()`，异常/缺席返回 undefined）；`freshEntries()` 改为——投影非 undefined 时用 `deriveProjectionEntries`，否则走既有 `buildHistoryEntries(currentTurnOutline(), chatWindowNodes())`；扩窗调度（`schedulePreload`）与既有降级逻辑保留；**数据面来源切换显式重置**——记录当前来源（projection/legacy），来源变化时 `nav.reset()`，不依赖 `navStep` 启发式判定（见 design D6 实现要点）
- [x] 3.3 `test/history.test.ts` 扩展：`deriveProjectionEntries`（含空条目/纯空白/连续重复/旧→新顺序）；导航状态机对投影列表的兼容（列表头部扩展与内容演进不打断、发送后尾部扩展重置）；既有 `buildHistoryEntries`/`deriveOutlineEntries`/`mergeOutlineWithWindow` 测试保持通过
- [x] 3.4 `pnpm build && pnpm typecheck` 全绿；`pnpm --filter @gif156359098/dsh-input-history test` 通过

## 4. 集成验证与收尾

- [ ] 4.1 重启 `dsh web` 后手工验证：构造 >50 轮长会话，冷开（不点「加载更早」）直接按 ↑ 逐条回忆，确认**窗口外条目为完整原文**（此前为 50 字符预览）；再验证发送新消息后可立即回忆（无刷新）
- [ ] 4.2 回归手测：↑/↓ 光标行边界、Shift/Alt/Ctrl/Meta 放行、IME 不劫持、@ 菜单守卫、徽标显示、越过最新恢复草稿、导航中发送消息重置——全部与现状一致
- [x] 4.3 更新 `README.md`「已知限制/数据源」节：主数据面改为 `dshInputHistory` 投影（完整文本、窗口无关、host 全量 fold），既有 turnOutline+扩窗合并降级为投影缺席兜底
- [x] 4.4 全量质量门：`pnpm lint && pnpm format && pnpm build && pnpm typecheck` 全部通过（test 在普通终端执行）
