# @gif156359098/dsh-subagent-models

在 DSH 会话顶部提供一个原生「子代理」Tab，显示本会话当前可访问的子代理模型列表，
并支持一键「同步为全局最新」。可选「会话打开时自动对齐」（默认关闭）。

## 背景

DSH 会话创建时会把子代理模型白名单（allowedModels）固化成一条 first-wins 的会话事件，
旧会话因此看不到中转站新配置的模型。本插件不改官方安装包、不改会话日志，而是运行时把
会话的子代理模型投影状态刷新为最新配置，并写入投影缓存（projcache）。

## 配置

- autoAlignOnLoad（默认 false）：开启后，会话打开时自动把「已有策略的旧会话」对齐到最新全局配置。

## 说明

- 新会话不注入（交给官方 agent/created 正常写入）。
- 只剔除 provider 已不存在的 route，且保底 1 条。
- 磁盘会话日志保持不变，仅更新投影缓存小文档。

## 开发

pnpm build / pnpm typecheck / pnpm test（测试需在普通终端跑，DSH 沙箱内 fork/exec 受限）。
