/**
 * 本包设置相关的共享常量（client 半，无 React/cordis 依赖，可直接单测）。
 */

/**
 * 本包的 settings namespace，= **profile 插件条目 id**。
 *
 * 0.1.7-alpha.1 起官方 settings 服务的 namespace 不再由插件自报，而是取 Loader 条目
 * 的 id（dsh-settings 源码：`ns: entry.options.id`）；客户端 `ctx.configForms.get()`
 * 收的也是这个 id（内部按 namespace 查共享 describe 镜像）。它等于本包
 * `cordis.patch.yml` 的行 id，**不能从包名推导**，故集中在这里，并由
 * test/settings-namespace.test.ts 断言它与 cordis.patch.yml 一致。
 */
export const SETTINGS_NAMESPACE = 'dsh-input-history'

/** host Config 的 maxEntries 默认值（见 src/index.ts 的 Config schema，保持同步）。 */
export const DEFAULT_MAX_ENTRIES = 256
