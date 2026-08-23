/** Settings section 导航与页面文案（中英）。 */
export const NS = 'settings-sync'

export const zh = {
  nav: '设置同步',
  intro:
    '登录 GitHub 账号，自动同步 DSH 完整环境（设置、插件配置、MCP 配置、插件清单）到私有 Gist；换新电脑一键还原。',
  // 登录区
  'login.title': '账号',
  'login.clientIdMissing': '首次使用需注册一个 GitHub OAuth App 并填入 Client ID。',
  'login.clientIdLabel': 'Client ID',
  'login.clientIdPlaceholder': '如 Iv1.xxxxxxxxxxxx',
  'login.openRegister': '注册 OAuth App（GitHub Developer settings）',
  'login.saveClientId': '保存',
  'login.button': '使用 GitHub 登录',
  'login.deviceTitle': '在浏览器中完成授权',
  'login.deviceStep': '打开授权页并输入设备码：',
  'login.openVerification': '打开授权页',
  'login.copyCode': '复制设备码',
  'login.copied': '已复制',
  'login.waiting': '等待授权…',
  'login.failed': '授权失败：{error}',
  'login.retry': '重新登录',
  'login.loggedInAs': '已登录：{login}',
  'login.logout': '登出',
  // 同步状态区
  'sync.title': '同步状态',
  'sync.lastSync': '上次同步：{time}',
  'sync.never': '从未同步',
  'sync.remote': '云端版本：{time}',
  'sync.syncNow': '立即同步',
  'sync.autoSync': '自动同步',
  'sync.encryption': '加密口令',
  'sync.encryptionHint': '设置口令后，上传内容将加密（AES-256-GCM），云端无法读取。',
  'sync.passphraseLabel': '口令',
  'sync.passphrasePlaceholder': '留空则明文存储',
  'sync.savePassphrase': '启用加密',
  'sync.disableEncryption': '关闭加密',
  'sync.clearPassphrase': '清除口令',
  'sync.convertHint': '云端当前为加密备份，请输入当前口令以转换为明文。',
  'sync.convertConfirm': '转换为明文',
  'sync.error': '同步出错：{message}',
  'sync.restoreError': '还原失败：{message}',
  'sync.convertError': '转换失败：{message}',
  // 冲突区
  'conflict.title': '同步冲突',
  'conflict.desc': '本地与云端均有修改（本地 {localAt} / 云端 {remoteAt}），自动同步已暂停。',
  'conflict.useLocal': '用本地覆盖云端',
  'conflict.useRemote': '用云端覆盖本地',
  'conflict.viewHistory': '查看历史',
  // 历史区
  'history.title': '历史版本',
  'history.empty': '暂无历史版本',
  'history.restore': '还原',
  'history.restoreConfirm': '还原到 {time} 的版本？当前配置将被备份。',
  'history.passphrasePrompt': '该备份已加密，请输入口令：',
  'history.restoreDone': '已还原，{installed} 个插件安装成功，{failed} 个失败。',
  // 还原安装结果
  'install.failedTitle': '以下插件安装失败（可复制命令手动安装）：',
  'install.copyCommands': '复制安装命令',
  'install.copied': '已复制',
  // 通用
  'common.saving': '保存中…',
  'common.busy': '处理中…',
  'common.close': '关闭',
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** dsh-settings-sync settings.section 页面文案（扁平点分键）。 */
    'settings-sync': keyof typeof zh
  }
}

export const en = {
  nav: 'Settings Sync',
  intro:
    'Sign in with GitHub to automatically sync your DSH environment (settings, plugin configs, MCP configs, plugin list) to a private Gist; one-click restore on a new machine.',
  'login.title': 'Account',
  'login.clientIdMissing': 'Register a GitHub OAuth App and enter its Client ID to get started.',
  'login.clientIdLabel': 'Client ID',
  'login.clientIdPlaceholder': 'e.g. Iv1.xxxxxxxxxxxx',
  'login.openRegister': 'Register OAuth App (GitHub Developer settings)',
  'login.saveClientId': 'Save',
  'login.button': 'Sign in with GitHub',
  'login.deviceTitle': 'Finish authorization in your browser',
  'login.deviceStep': 'Open the authorization page and enter the device code:',
  'login.openVerification': 'Open authorization page',
  'login.copyCode': 'Copy device code',
  'login.copied': 'Copied',
  'login.waiting': 'Waiting for authorization…',
  'login.failed': 'Authorization failed: {error}',
  'login.retry': 'Retry login',
  'login.loggedInAs': 'Signed in as {login}',
  'login.logout': 'Sign out',
  'sync.title': 'Sync status',
  'sync.lastSync': 'Last sync: {time}',
  'sync.never': 'Never synced',
  'sync.remote': 'Remote version: {time}',
  'sync.syncNow': 'Sync now',
  'sync.autoSync': 'Auto sync',
  'sync.encryption': 'Encryption passphrase',
  'sync.encryptionHint':
    'With a passphrase, uploaded data is encrypted (AES-256-GCM); the cloud cannot read it.',
  'sync.passphraseLabel': 'Passphrase',
  'sync.passphrasePlaceholder': 'Leave empty for plain text',
  'sync.savePassphrase': 'Enable encryption',
  'sync.disableEncryption': 'Disable encryption',
  'sync.clearPassphrase': 'Clear passphrase',
  'sync.convertHint':
    'The cloud backup is encrypted. Enter the current passphrase to convert to plain text.',
  'sync.convertConfirm': 'Convert to plain text',
  'sync.error': 'Sync error: {message}',
  'sync.restoreError': 'Restore failed: {message}',
  'sync.convertError': 'Convert failed: {message}',
  'conflict.title': 'Sync conflict',
  'conflict.desc':
    'Local and remote both changed (local {localAt} / remote {remoteAt}); auto sync paused.',
  'conflict.useLocal': 'Use local over remote',
  'conflict.useRemote': 'Use remote over local',
  'conflict.viewHistory': 'View history',
  'history.title': 'History',
  'history.empty': 'No history yet',
  'history.restore': 'Restore',
  'history.restoreConfirm': 'Restore the version from {time}? Current config will be backed up.',
  'history.passphrasePrompt': 'This backup is encrypted. Enter the passphrase:',
  'history.restoreDone': 'Restored. {installed} plugins installed, {failed} failed.',
  'install.failedTitle': 'These plugins failed to install (copy the commands to install manually):',
  'install.copyCommands': 'Copy install commands',
  'install.copied': 'Copied',
  'common.saving': 'Saving…',
  'common.busy': 'Working…',
  'common.close': 'Close',
}
