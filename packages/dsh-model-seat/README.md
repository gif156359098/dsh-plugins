# 模型工具行 · dsh-model-seat

[English](./README.en.md) | 简体中文

把「模型 / 推理等级 / 团队协作」三个控件常驻在输入框工具行。
模型菜单按「供应商 → 模型」两级展开，支持常用置顶、最近使用与全局搜索，控件顺序可自定义。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/controls-dark.png">
  <img alt="输入框工具行上的三个控件：模型、推理等级、团队协作" src="./docs/images/controls-light.png" width="640">
</picture>

## 它解决什么问题

DSH 把模型、推理等级、团队协作都收进输入框旁的层层菜单：换模型要点开菜单、再选供应商、再选模型；调推理强度还要另开一处。频繁切换时很打断节奏。

本插件把这三项平铺成输入框工具行上的一行控件：一眼看到当前模型，拖动滑块调推理强度，一键开关团队协作，不必反复进出菜单。

## 功能

- 模型菜单：一级列出供应商，悬停展开二级模型浮层；顶部搜索行可按 / 直接调出，支持按名称跨供应商搜索；常用与最近使用置顶，常切模型一步可达。
- 推理等级滑块：直接拖动，或用键盘左右键微调；浮层实时显示当前等级名，提交失败自动回退到原值。
- 团队协作开关：一键开启或停用智能体团队协作；若本会话已选过模型，停用前会二次确认，避免误关。
- 布局自适应：窗口变窄时自动切到窄屏 / 紧凑档（滑块退化成图标、只留开关），不挤占输入框。
- 控件顺序可配置：模型、等级、团队三项的先后顺序可在设置里调整。
- 复用官方模型目录与会话状态，不改变 DSH 原有行为。

## 模型菜单

一次点开即可完成三种切换：两级选择、常用与最近、全局搜索。

**① 供应商 → 模型 两级展开**：一级列供应商，悬停即展开该供应商的模型列表，点一项即切换。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/model-menu-dark.png">
  <img alt="模型菜单：一级列出供应商，悬停展开二级模型列表" src="./docs/images/model-menu-light.png" width="620">
</picture>

**② 常用与最近置顶**：本机切换次数多的模型以「常用」置顶（图钉），其余按最近使用排在其后（时钟），常切模型一步可达。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/menu-shortlist-dark.png">
  <img alt="菜单顶部的「常用与最近」短名单" src="./docs/images/menu-shortlist-light.png" width="420">
</picture>

**③ 全局搜索**：按 / 或点顶部搜索行，跨所有供应商按名称或 ID 搜索，右侧标注所属供应商。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/menu-search-dark.png">
  <img alt="全局搜索：跨供应商结果，右侧标注供应商" src="./docs/images/menu-search-light.png" width="460">
</picture>

## 使用

- 点模型名打开菜单；悬停某个供应商即展开它的模型列表，点一项即切换。
- 键盘：上 / 下移动、右展开供应商、左收起、Home / End 跳首尾、Enter 选择、Esc 逐级退出。
- 按 /（焦点不在输入框时）直接打开菜单并进入搜索。
- 拖动推理等级滑块，或聚焦后按左右键；点右侧开关开关团队协作。

## 安装

本插件是 DSH 的 profile bundle。把包加入你的 profile 后重启即可：

```bash
# 本地开发（替换为你的仓库路径）
dsh plugin --profile web add link:/path/to/dsh-model-seat
# 发布后
dsh plugin --profile web add @gif156359098/dsh-model-seat
```

控件顺序可在 设置 → 插件 中配置。

## 兼容性

- DSH 0.2.x（0.2.3 桌面版实测）。
- 无第三方运行时依赖。

## 许可证

随仓库发布，见仓库 LICENSE。
