# dsh-settings-sync

DSH 设置同步（类 VSCode Settings Sync）：GitHub 账号 + 私有 Gist，自动同步 DSH 完整环境到云端，换新电脑一键还原。

- 同步范围：`settings.yaml`、`cordis.patch.yml`、`profiles/web/`（package.json / pnpm-workspace.yaml / cordis.patch.yml）、全部插件与 usage 的 `config.json`
- 自动同步：本地变更停止 5 秒后自动推送；冲突时暂停并手动解决；历史版本可随时还原
- 可选加密：设置口令后云端只存元数据 + 加密数据（AES-256-GCM + scrypt）
- 还原自动装插件：从备份的 profile 解析插件清单逐个 `dsh plugin add`，失败项给出可复制命令

## 工作原理（简要）

- **host 全权**：同步引擎、GitHub 设备码登录、私有 Gist 存储、冲突检测、历史版本、插件安装全部在 host 侧（`src/`），通过 `/dsh-settings-sync/*` 路由（status / login / sync-now / conflicts / history / restore / config 等）供页面调用
- **设置页面**：官方设置弹窗侧边栏的「设置同步」页面（`settings.section` slot，order 17，紧跟 MCP 服务），纯展示与操作入口，不参与同步逻辑
- **数据目录**：`~/.dsh/plugins/dsh-settings-sync/`
  - `config.json`：Client ID、autoSync、加密口令
  - `state.json`：machineId、gistId、同步基线、最近同步时间、冲突标记
  - `token.json`：GitHub access token（gist scope，明文保存在本机）
  - `backups/`：每次应用云端变更前，当前文件按时间戳备份在此

## 前置：注册 GitHub OAuth App

1. 打开 <https://github.com/settings/developers> → **New OAuth App**
2. Application name 随意填写；Homepage URL 随意（如 `https://github.com`）
3. **Authorization callback URL 填 `http://localhost`**——设备码授权流不会真实跳转回调，但 GitHub 要求必填；本插件为 public client，**不需要 Client secret**
4. 创建后复制 **Client ID**（注意不是 Client secret）
5. 打开 dsh web → 设置弹窗 → 侧边栏「设置同步」→ 在「Client ID」输入框填入并保存（输入即自动保存）

## 使用流程

### 1. 登录（设备码授权）

1. 设置同步页点击 **[使用 GitHub 登录]** → 页面显示设备码与授权链接
2. 打开 <https://github.com/login/device>（或页面给出的链接）→ 输入设备码 → 授权（scope: `gist`）
3. 授权完成后页面自动出现账号名，即登录成功；登录成功会**立即执行首次同步**

> 设备码约 15 分钟有效（以 GitHub 页面提示为准）。登录态保存在 `token.json`，重启 dsh web 后自动恢复会话并同步一次。

### 2. 自动同步行为

- **本地变更 → 推送**：监听 `~/.dsh`（settings.yaml / cordis.patch.yml）、`profiles/web/`、`plugins/` 目录，变更停止 **5 秒**（debounce）后自动执行同步
- **云端变更 → 拉取**：点 **[立即同步]** 按钮，或任意本地变更触发同步时，都会与云端做三方对比并拉取最新。注意：当前版本**没有后台定时轮询**，纯云端变更不会自动出现在本地，请手动点「立即同步」或随意改动本地配置触发
- **三方对比**：以「上次同步基线」为锚对比本地与云端——只有一边变 → 快进合并；**两边都变 → 冲突**
- **冲突**：自动同步暂停，页面冲突区显示两端修改时间，选择 **[用本地覆盖云端]** 或 **[用云端覆盖本地]** 后恢复自动同步
- **autoSync 开关**：关闭后不再自动推送/拉取（「立即同步」仍可用）

### 3. 换新电脑还原

1. 新机器安装 DSH 与插件（git 直装见仓库根 README「跨电脑私有使用」节；本地 tarball 见「本地模拟 npm 发布/安装」节）
2. 设置同步页填入 Client ID → 登录
3. 点 **[立即同步]** 拉取最新环境；或从「历史版本」列表选一个版本 **[还原]**（加密模式需输入口令）
4. 还原会先把当前文件备份到 `backups/<时间戳>/`，再应用云端内容
5. **插件自动安装**：从备份的 `dsh-profile.json` 解析插件清单，逐个执行 `dsh plugin --profile web add <spec>`（官方 core 除外，失败不阻塞）；安装失败的项会列出**可复制命令**，手动执行即可

## 加密口令（可选）

- 在同步状态区输入口令并保存，**下次推送起**云端 Gist 只保留两个文件：`dsh-sync-meta.json`（元数据）+ `dsh-backup.enc`（AES-256-GCM 加密数据，scrypt 派生密钥），本地 4 个数据文件不再明文上云
- 口令**仅保存在本机** `config.json`，不会上传；换机还原时需手动输入口令解密
- **口令遗忘**：加密备份无法解密恢复（无找回机制）；本地文件不受影响，可清除口令后继续本地使用
- **清除口令**：随时可在页面清除，配置回到明文模式。注意：云端若仍存有加密数据，清除口令后拉取会因缺少口令而报错——重新设置口令即可恢复，或删除该 gist 后重新同步（首次推送将创建新的明文 gist）

## 常见问题

- **还原时插件安装失败**：git 直装依赖 pnpm 的 allowBuilds 批准，报错会打印完整写法（profile 的 `pnpm-workspace.yaml` 加 `allowBuilds: { <key>: true }`，key 必须带精确 commit hash），详见仓库根 README「跨电脑私有使用」节。页面已给出失败项的可复制命令，手动执行即可
- **出现冲突怎么办**：冲突说明本机与云端各自改了内容，自动同步已暂停。确认哪边是对的：本机为准选「用本地覆盖云端」，云端为准选「用云端覆盖本地」（被覆盖一侧的内容会先备份到 `backups/`）
- **备份存在哪里**：登录的 GitHub 账号的**私有 Gist**，在 <https://gist.github.com> 按 description **`DSH Settings Sync Backup`** 搜索即可找到；每次推送产生一个新版本（GitHub 自动记录 commits）
- **加密口令忘了**：见「加密口令」节——加密备份不可恢复，本地文件不受影响
- **想彻底停用**：关闭 autoSync 即可停止自动同步；[退出登录] 断开账号（云端数据保留，重新登录可再次同步）

## GUI 手工验证清单（10 项）

按以下顺序在真实环境验证（配合真实 GitHub 账号）：

1. 重启 `dsh web` → 打开设置弹窗 → 侧边栏出现「设置同步」（MCP 服务下方，order 17），样式与官方一致（对照仓库 AGENTS.md UI 一致性清单）
2. 注册 GitHub OAuth App（Callback URL 填 `http://localhost`）→ 填入 Client ID → 保存成功
3. [使用 GitHub 登录] → 显示设备码 → 打开授权页输入 → 授权 → 页面出现账号名
4. 修改 `~/.dsh/settings.yaml` → 5 秒内自动推送 → GitHub 打开 gist（按 description 找到）确认内容更新
5. 直接在 GitHub 网页改 gist 文件 → 点「立即同步」→ 本地文件被更新（当前版本无后台轮询，等待不会生效）
6. 双端都改 → 页面出现冲突区 + 自动同步暂停 → [用本地覆盖云端] → 恢复
7. 历史版本列表 → 还原旧版本 → 文件变回 + 云端归位
8. 设置加密口令 → gist 只剩 meta + enc → 再改配置 → 推送后 enc 更新 → 清除口令 → 回到明文配置（云端加密数据需按「加密口令」节处理）
9. 换新机（或备份 `~/.dsh` 后清空）→ 登录 → 还原 → 配置文件齐全 + 插件自动安装（失败项给出可复制命令）
10. 应用云端变更前 `plugins/dsh-settings-sync/backups/` 存在时间戳备份
