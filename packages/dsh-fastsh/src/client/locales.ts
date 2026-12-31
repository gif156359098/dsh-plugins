export const NS = 'fastsh'

export const zh = {
  'config.unavailable': '插件未加载或未启用，配置不可用',
  'config.readOnly': '当前只读，无法修改设置',
  'config.saveFailed': '保存失败，请重试',
  'config.save': '保存',
  'config.saving': '保存中…',
  'config.overridden': '已覆盖',
  'config.reset': '恢复默认',
  'config.invalid': '取值无效',
  'config.persistent': '常驻 fastsh.exe',
  'config.persistentHint':
    '开启后插件维持一个常驻 fastsh.exe 进程并复用其缓存与会话；关闭后每次调用单独启动 fastsh.exe，执行完成即退出。',
  'config.fastshPath': 'fastsh.exe 路径',
  'config.fastshPathHint':
    '留空则优先使用内置或已升级的 FastSH（2.0.1 及以上）；填写后强制使用该 fastsh.exe。',
  'config.discoveryMode': '工具发现模式',
  'config.discoveryModeHint':
    '默认全部注册：启动时注册所有 FastSH 工具，便于与官方工具竞争或被替换；按需模式只注册核心工具，其余由 fastsh_discover 加载（重启插件后生效）。',
  'config.discoveryModeOnDemand': '按需加载',
  'config.discoveryModeEager': '全部注册',
  'config.replaceOfficialTools': '替换官方同类工具',
  'config.replaceOfficialToolsHint':
    '开启后，对 PTC 模式且 FastSH 可用的会话，隐藏官方 pwsh/bash/read/write/edit/apply_patch/grep/glob 并在内存中把其提示词改写为 FastSH 对应工具；若同时开启下方“保留官方 bash”，则不隐藏 bash 也不改写其提示词。保留 read_image、web、subagent 等其它工具与第三方插件工具。关闭开关或卸载插件后自动恢复官方工具。',
  'config.preserveOfficialBash': '保留官方 bash',
  'config.preserveOfficialBashHint':
    '仅在开启“替换官方同类工具”时生效：保留官方 bash 工具且不改写其提示词，其余同类工具仍按 FastSH 替换。适用于 bash 由 Niubash 等带操作系统沙箱的执行器提供、需要与 fastsh_run 共存的场景。',
  'config.timeoutMs': '默认超时（毫秒）',
  'config.timeoutMsHint': '命令默认超时时间，范围 1000–1800000 毫秒。',
  'config.timeoutMsInvalid': '需为 1000–1800000 的整数',
  'engine.title': 'FastSH 引擎',
  'engine.immediate': '立即生效',
  'engine.subtitle': '版本管理与切换立即生效，不随上方保存提交。',
  'engine.loading': '正在读取引擎状态…',
  'engine.active': '当前生效',
  'engine.pathLabel': '可执行文件',
  'engine.bundled': '内置版本',
  'engine.installed': '已安装版本',
  'engine.latest': '最新可用',
  'engine.notChecked': '尚未检查',
  'engine.none': '无',
  'engine.bundledMissing': '内置二进制缺失',
  'engine.activeSuffix': '（当前）',
  'engine.previousSuffix': '（上一版）',
  'engine.checkUpdate': '检查更新',
  'engine.checking': '检查中…',
  'engine.upgrade': '升级到',
  'engine.upgrading': '升级中…',
  'engine.useBundled': '恢复内置版本',
  'engine.rollback': '回退到',
  'engine.upToDate': '已是最新兼容版本。',
  'engine.requiresPluginUpgrade':
    'GitHub 最新稳定版 v{version} 超出插件兼容范围（>= 2.0.1 < 3.0.0），需先升级 dsh-fastsh 插件。',
  'engine.overrideHint':
    '当前由自定义 fastsh.exe 路径或 DSH_FASTSH_PATH 覆盖，升级与切换暂不生效；请先清除覆盖。',
  'engine.error': '版本管理出错：{message}',
  'engine.opChecking': '正在检查更新…',
  'engine.opDownloading': '正在下载…',
  'engine.opProgress': '{received} / {total} MB',
  'engine.opReceived': '{received} MB',
  'engine.opVerifying': '正在校验并验证二进制…',
  'engine.opSwitching': '正在切换版本…',
  'engine.opDone': '操作完成',
  'engine.sourceBundled': '内置',
  'engine.sourceManaged': '已升级',
  'engine.sourceConfigured': '自定义路径',
  'engine.sourceEnv': '环境变量',
  'engine.sourcePath': '系统 PATH',
  'engine.sourceLocalAppdata': '用户目录',
  'engine.sourceMissing': '未找到',
}

export type FastshLocaleKey = keyof typeof zh

export const en = {
  'config.unavailable': 'The plugin is not loaded or enabled; its settings are unavailable',
  'config.readOnly': 'Read-only; settings cannot be changed',
  'config.saveFailed': 'Failed to save. Please try again',
  'config.save': 'Save',
  'config.saving': 'Saving…',
  'config.overridden': 'Overridden',
  'config.reset': 'Reset to defaults',
  'config.invalid': 'Invalid value',
  'config.persistent': 'Keep fastsh.exe resident',
  'config.persistentHint':
    'When on, the plugin keeps one resident fastsh.exe process and reuses its cache and sessions. When off, each call starts fastsh.exe and stops it when the call completes.',
  'config.fastshPath': 'fastsh.exe path',
  'config.fastshPathHint':
    'Leave empty to prefer the bundled or upgraded FastSH (2.0.1 or newer); set a path to force that fastsh.exe.',
  'config.discoveryMode': 'Tool discovery mode',
  'config.discoveryModeHint':
    'Eager (default) registers every FastSH tool at startup so it can compete with or replace the official tools; on-demand registers only the core tools and loads the rest through fastsh_discover (takes effect after the plugin reloads).',
  'config.discoveryModeOnDemand': 'On demand',
  'config.discoveryModeEager': 'Eager',
  'config.replaceOfficialTools': 'Replace equivalent official tools',
  'config.replaceOfficialToolsHint':
    'When on, PTC sessions with a healthy FastSH hide the official pwsh/bash/read/write/edit/apply_patch/grep/glob tools and rewrite their prompt guidance in memory to the dsh-fastsh equivalents. If “Keep official bash” is also on, bash stays visible and its guidance is left untouched. Other tools such as read_image, web, subagent, and third-party plugin tools stay visible. Turning the switch off or unloading the plugin restores the official tools.',
  'config.preserveOfficialBash': 'Keep official bash',
  'config.preserveOfficialBashHint':
    'Only applies when “Replace equivalent official tools” is on: keep the official bash tool and its prompt guidance instead of hiding or rewriting them, while the other equivalent tools are still replaced by FastSH. Use this when bash is backed by an OS-sandboxed executor such as Niubash and should coexist with fastsh_run.',
  'config.timeoutMs': 'Default timeout (ms)',
  'config.timeoutMsHint': 'Default command timeout, from 1000 to 1800000 milliseconds.',
  'config.timeoutMsInvalid': 'Must be an integer between 1000 and 1800000',
  'engine.title': 'FastSH engine',
  'engine.immediate': 'Applies immediately',
  'engine.subtitle':
    'Version management and switching take effect immediately and are not submitted with the settings above.',
  'engine.loading': 'Reading engine status…',
  'engine.active': 'Active',
  'engine.pathLabel': 'Executable',
  'engine.bundled': 'Bundled',
  'engine.installed': 'Installed',
  'engine.latest': 'Latest compatible',
  'engine.notChecked': 'Not checked yet',
  'engine.none': 'None',
  'engine.bundledMissing': 'Bundled binary missing',
  'engine.activeSuffix': ' (active)',
  'engine.previousSuffix': ' (previous)',
  'engine.checkUpdate': 'Check for updates',
  'engine.checking': 'Checking…',
  'engine.upgrade': 'Upgrade to',
  'engine.upgrading': 'Upgrading…',
  'engine.useBundled': 'Restore bundled version',
  'engine.rollback': 'Roll back to',
  'engine.upToDate': 'Already the latest compatible version.',
  'engine.requiresPluginUpgrade':
    "The latest stable release v{version} is outside this plugin's compatible range (>= 2.0.1 < 3.0.0); upgrade the dsh-fastsh plugin first.",
  'engine.overrideHint':
    'A custom fastsh.exe path or DSH_FASTSH_PATH overrides the engine, so upgrades and switches have no effect until the override is cleared.',
  'engine.error': 'Engine management failed: {message}',
  'engine.opChecking': 'Checking for updates…',
  'engine.opDownloading': 'Downloading…',
  'engine.opProgress': '{received} / {total} MB',
  'engine.opReceived': '{received} MB',
  'engine.opVerifying': 'Verifying the binary…',
  'engine.opSwitching': 'Switching versions…',
  'engine.opDone': 'Done',
  'engine.sourceBundled': 'Bundled',
  'engine.sourceManaged': 'Upgraded',
  'engine.sourceConfigured': 'Custom path',
  'engine.sourceEnv': 'Environment',
  'engine.sourcePath': 'System PATH',
  'engine.sourceLocalAppdata': 'User directory',
  'engine.sourceMissing': 'Not found',
} satisfies Record<FastshLocaleKey, string>

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** dsh-fastsh config form copy. */
    fastsh: FastshLocaleKey
  }
}
