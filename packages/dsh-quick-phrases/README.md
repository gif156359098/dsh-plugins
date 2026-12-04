# 快捷短语 · dsh-quick-phrases

[English](./README.en.md) | 简体中文

把常用回复存成短语，一键插入或直接发送；还会从你反复输入的短句里，自动提炼候选。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/panel-dark.png">
  <img src="./docs/images/panel-light.png" alt="快捷短语面板：搜索框、我的短语列表、即发徽标与快捷键提示" width="720">
</picture>

## 它解决什么问题

「好的，我看下」「收到，马上处理」「这部分我稍后补上」——这些客套又高频的回复，每次都要重新打一遍，既费时又容易打得不一致。

快捷短语把它们变成可复用的条目：需要时打开面板，搜一下、敲个回车就能插入或发送，省下重复输入的时间。

## 功能

- 工具行「快捷短语」按钮一键打开面板，常用回复随手可取。
- 面板支持搜索、上下键选择、回车插入，Ctrl / ⌘ + 回车直接发送。
- 单条短语可设为「即发」，回车即发送、省去再确认一步。
- 从你反复输入的短句里自动提炼候选，攒下来的常用话不用手动录入。
- 管理页里可增删短语、启停条目、设置默认动作与提炼开关。

## 管理页

打开管理页即可集中打理所有短语：设置默认动作、开关自动提炼、浏览并删除条目，也能添加新短语、查看提炼出的候选。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/manage-dark.png">
  <img src="./docs/images/manage-light.png" alt="快捷短语管理页：默认动作、提炼开关、短语列表与删除、添加、候选" width="720">
</picture>

## 使用

- 点输入框工具行上的「快捷短语」按钮打开面板。
- 在面板里输入关键词搜索，用上下键挑选，回车插入到输入框，或 Ctrl / ⌘ + 回车直接发送。
- 把常用的一条设为「即发」，以后回车就送出，不再多按一步。
- 在管理页里增删短语、启停条目、调整默认动作，以及打开或关闭自动提炼。

## 安装

本插件是 DSH 的 profile bundle。把包加入你的 profile 后重启即可：

```bash
# 本地开发（替换为你的仓库路径）
dsh plugin --profile web add link:/path/to/dsh-quick-phrases
# 发布后
dsh plugin --profile web add @gif156359098/dsh-quick-phrases
```

## 兼容性

- DSH 0.2.x（0.2.3 桌面版实测）。

## 许可证

随仓库发布，见仓库 LICENSE。
