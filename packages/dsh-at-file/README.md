# @gif156359098/dsh-at-file

> [!WARNING]
> **已退役（since 0.1.2-alpha.2）**：@ 文件/目录引用已由官方 ui-reference 覆盖（含下钻），不再推荐使用。

DSH web 插件：在输入框输入 `@` 快捷引用工作区文件与目录。

- 菜单、非胶囊引用渲染（@ 字形 + 图标 + 完整相对路径文本）、整段删除/复制、发送序列化全部复用官方 rc.8 输入触发管道，UI 与官方一致
- 触发：任意位置输入 `@`（词边界防误触发）
- 候选：文件/目录统一前缀图标（📄 / 📁），目录带尾部斜杠 `src/`；选择目录后插入 `@src/` 纯文本并继续补全下一级，agent 可自行探索目录内容
- 引用文本/模型文本：完整相对路径（posix 分隔符），模型侧带 `@` 前缀；剪贴板：`@相对路径`
- 排除规则：设置→插件→可配置 中编辑（默认排除 node_modules/.git/dist 等，即时生效）
- 快速过滤：非文件 `@` 文本（npm 包名、自然语言等）在菜单打开前被同步过滤（路径特征规则 + 文件索引），无候选框闪烁；规则可在设置中配置（预设：CJK 长句 ≥12 字符且不含 `.` 与 `/`、非法路径字符、索引无匹配即关、含 `/` 的 query 首段非工作区目录即关、空 `@` 不弹出全部文件——输入字符后才展示候选）

## 结构

双面包插件（host + 浏览器）：

- `src/index.ts`（host）：`at-file` 设置 namespace（enabled + includeDirs + exclude + fastReject）+ `/dsh-at-file/search` HTTP 路由
- `src/search.ts`（host 纯内核）：递归遍历、排除剪枝、隐藏条目、符号链接跳过、文件+目录收集（同层目录优先）、排序、预算/上限
- `src/client/`（浏览器）：注册官方 `inputTriggers` 的 `@` source（insert 路径，原子 chip）；`fast-reject.ts` 路径特征规则 + `file-index.ts` 会话索引（warm/搜索合并/防抖/定期维护），`candidates()` 三层管线同步过滤非文件文本
- `scripts/build.mjs`：esbuild 双端构建（host ESM + client loader 包装格式）
- `cordis.patch.yml` + package.json 的 `dsh.bundle`/`dsh.client` 声明

## 开发

```bash
cd packages/dsh-at-file
pnpm install
pnpm build        # 改 client 后 HMR 自动热更（无需刷新浏览器）
pnpm test         # vitest（search/handler/source 三套）
pnpm typecheck
```

## 接入 profile

```bash
# 仓库与 profile 同机、走 workspace（office 布局）：
#   profile 的 pnpm-workspace.yaml 加 packages/*，然后：
dsh plugin --profile web add @gif156359098/dsh-at-file

# 跨电脑/跨盘（home 布局）：直接用 link 绝对路径
dsh plugin --profile web add link:F:\workspace\dsh-plugins\packages\dsh-at-file
```

改 host 代码后需重启 `dsh web`；改 client 代码只需 `pnpm build`（client-hmr 轮询 bundle mtime）。

## 已知限制

- 菜单组标题显示 `file`（官方对第三方 source 不开放组标题本地化）
- 粘贴 `@路径` 文本不会自动变 chip（官方 paste-upgrade 未接线）
- 目录选择后为纯文本继续补全（不生成结构化引用），直接发送时模型收到 `@目录/` 文本
- 路径含空格的子文件/目录暂不支持官方引号语法（`@"path"`），保持 `@${ref}` 直插（后续增强）
- 新建文件后存在短暂索引窗口（防抖 ~300ms 后台刷新后恢复；期间该文件名可能被快速过滤）
- 快速过滤的索引判定依赖插件自身 search 路由的 `index=1` 全量模式；上游宿主若开放 `shouldTrigger` 契约钩子可进一步前移判定（当前版本不改宿主包）
- 与工作区目录/文件同名的短 `@` 文本（如工作区真有 `core/` 时输入 `@core`）无法与真实引用区分，会正常弹出候选（宁漏勿杀；继续输入不匹配时由索引快miss关闭）
