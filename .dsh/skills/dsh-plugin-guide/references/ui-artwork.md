# 插件图标（package artwork）与详情页预览图

> 来源：deepseek-ai/deepseek-harness @ 9e7a0955（2026-12-17）：`.agents/skills/dsh-official-plugin-artwork/SKILL.md`；与本仓库 `AGENTS.md`「插件图标」一节对齐。官方另有 `dsh-doc` skill 的 `references/artwork.md` 负责主题、绘制与导出细则（未收录进本仓库，如需细节查官方仓库）。

## 1. 定位

- 插件图标（卡片 36 / 行首 30 的瓦片）是**包物料**，与操作图标（toolbar / action icons）角色不同：视觉重量协调不要求两者绘制边界、单色填充或几何完全一致。
- 不新造品牌标识；不改产品名、标识符或无关图标。复用已有调色板，参考官方插件 `icon.svg`（如 `packages/experimental/auto-review/icon.svg`、`packages/subagent/subagent-codex/icon.svg`）。鲜艳配色需设计许可。

## 2. 包物料规则（本项目落地版）

- **manifest 顶层 `icon` 字段**声明相对 manifest 的路径，值如 `"./icon.svg"`；扩展名限 `.svg/.png/.jpg/.jpeg/.webp`，**≤ 256 KiB**，realpath 解析后必须在包目录内。官方 `readPluginMeta` 读取后翻成 base64 data URL；客户端用 `<img width={36|30}>` 渲染在 48/40px 瓦片里（`border-radius: 10px`，`object-fit: contain`）。
- 缺省或解码失败回落官方默认图标（`PluginArtworkDefault` / `PluginArtworkSubagent`）——不会报错，只是"看着像默认图标"。
- **画布按官方 36×36 网格**（与官方 `PluginArtwork*` 同格）。
- `<img>` 里的 SVG **拿不到 `currentColor`、不跟随页面主题**（DSH 主题不是 `prefers-color-scheme`）⇒ 颜色在 SVG 里定死，用官方品牌色板：主形 `#67C7FE → #3F77D8` 蓝色线性渐变，点缀 `#45D9E7` 青 / `#F2AF63` 橙（板来自官方实验包 `icon.svg` 实拍）。
- **彩色图标一律纯填充、无描边**；形制参考官方样例：单渐变整体填充（voice-input 形）或多色块面 + 渐变（agent-team 形）。
- 同时把 `icon.svg` 加进 `package.json` 的 `files`，否则 tarball 里没有它；发布前用 `npm pack --dry-run --json` 确认 `icon.svg`、`locale/*.json`、`docs/**` 进包。
- SVG 文档之间不共享 id；内联 React 图标需每实例唯一 id（包图标是独立 SVG 文件，无此问题）。
- 资产改动保持局部：不为显示图标加运行时依赖、primitives 导出或渲染器特例。

## 3. 可选功能预览图（插件详情页）

- 详情页由 `locale/<lang>.json` 的 `meta.detail` 指向包内 Markdown（如 `docs/DETAIL.md` / `docs/DETAIL.zh.md`），可放多张相对图片（png/jpg/jpeg/gif/webp/avif/svg），相对文档所在目录解析，原始 HTML（`<picture>`/`<img>`）被丢弃 ⇒ 详情只写纯 Markdown，不靠 `<picture>` 做双主题。
- 预览图（`docs/images/*.png`）是功能截图，不是图标；拷真实功能截图，保留客观比例；`docs` 必须在 `files` 里（README 的 `./docs/images/*.png` 同理，否则破图）。
- 小图标（`icon.svg`）保持纯几何矢量；预览图可使用位图截图。

## 4. 审查与验证

1. 不确定的几何先在 git-ignored 目录出几张编号备选，选定后再落地；草稿与既有文件都不算批准。
2. 构建后用真实页面核对：插件页卡片、行首、详情页在**明暗两主题**下的观感（瓦片、标签、相邻卡片、主题材质一起看）。
3. 图标与操作图标分开评估；结构检查（尺寸/格式/files）不替代视觉审查。
