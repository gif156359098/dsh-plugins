# 输入历史 · dsh-input-history

[English](./README.en.md) | 简体中文

在输入框里按上 / 下方向键，翻出并复用之前发过的内容，像终端历史一样顺手。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/recall-dark.png">
  <img src="./docs/images/recall-light.png" alt="空输入框按上方向键唤出历史，工具行显示「历史 1/3」徽标" width="720">
</picture>

## 它解决什么问题

想重用几十秒前发过的提示词，往往要回到对话里翻找、再复制粘贴，很打断节奏。DSH 的输入框本身也没有「往上翻历史」的习惯动作。

本插件让输入框像终端一样记住你发过的话：按上方向键逐条回忆，按下方向键回到更新的一条，找到后改一改就能再发。

## 功能

- 上方向键逐条回忆更早的输入，下方向键前进到更新的一条。
- 越过最新一条时，下方向键恢复你正在写的草稿，不丢内容。
- 回忆时工具行显示「历史 n/m」徽标，一眼看清当前翻到第几条、共几条。
- 回忆出来的内容照常可以编辑，改完直接发送。
- 只在草稿为空时触发，不会打断你正在写的内容。
- 历史按会话独立保存，切换会话互不干扰。

## 使用

- 输入框为空时按上方向键，唤出最近一条输入；反复按可继续往前翻。
- 按下方向键往更新的方向走，越过最新一条即恢复原来的草稿。
- 回忆出来的是纯文本，改完按下发送即可。
- 草稿里已有内容时，上 / 下方向键保持 DSH 原本的光标移动行为，不会触发历史。

## 安装

本插件是 DSH 的 profile bundle。把包加入你的 profile 后重启即可：

```bash
# 本地开发（替换为你的仓库路径）
dsh plugin --profile web add link:/path/to/dsh-input-history
# 发布后
dsh plugin --profile web add @gif156359098/dsh-input-history
```


## 兼容性

- DSH 0.2.x（0.2.3 桌面版实测）。
- 无第三方运行时依赖。

## 许可证

随仓库发布，见仓库 LICENSE。
