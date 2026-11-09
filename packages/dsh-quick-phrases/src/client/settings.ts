/**
 * 本包设置相关的共享常量（client 半，无 React/cordis 依赖，可直接单测）。
 */

/**
 * 本包的 settings namespace，= **profile 插件条目 id**（也等于 cordis.patch.yml 的行 id）。
 * 0.1.7-alpha.1 起官方 settings 服务不再由插件自报 namespace，而是取 Loader 条目 id；
 * 客户端 ctx.configForms.get() 收的同样是这个 id。它不能从包名推导。
 */
export const SETTINGS_NAMESPACE = 'dsh-quick-phrases'

/** host Config 的默认值（见 src/index.ts 的 Config schema，保持同步）。 */
export const DEFAULT_SETTINGS = {
  defaultAction: 'insert' as 'insert' | 'send',
  miningEnabled: true,
  maxPhraseLength: 20,
  minOccurrences: 5,
  miningLimit: 20,
}
