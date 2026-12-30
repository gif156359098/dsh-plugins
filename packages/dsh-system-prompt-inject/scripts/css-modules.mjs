import { basename } from 'node:path'
import { transform } from 'lightningcss'

/**
 * 复刻官方 dsh-css 插件（deepseek-harness tsdown.config.ts）：
 * lightningcss cssModules `[hash]_[local]` + minify，产出与官方
 * `lib/client.js` 中 `\0dsh-css:` 模块逐字同构的三段式代码。
 * @param {{ source: string, pkgId: string, fileId: string, modules?: boolean }} input
 * @returns {string} JS 模块代码（CSS 字符串 + 去重注入 + export default 类名映射）
 */
export function compileCssModule({ source, pkgId, fileId, modules = true }) {
  const r = transform({
    filename: pkgId + '/' + fileId,
    code: Buffer.from(source),
    cssModules: modules ? { pattern: '[hash]_[local]' } : false,
    minify: true,
  })
  const classMap = {}
  if (modules) {
    for (const [local, exp] of Object.entries(r.exports ?? {})) classMap[local] = exp.name
  }
  const tagId = pkgId + '/' + basename(fileId)
  return [
    `const css = ${JSON.stringify(r.code.toString())};`,
    `const tagId = ${JSON.stringify(tagId)};`,
    'if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId) + "]") === null) {',
    '  const tag = document.createElement("style");',
    `  tag.dataset.plugin = ${JSON.stringify(pkgId)};`,
    '  tag.dataset.pluginCss = tagId;',
    '  tag.textContent = css;',
    '  document.head.appendChild(tag);',
    '}',
    `export default ${JSON.stringify(classMap)};`,
  ].join('\n')
}
