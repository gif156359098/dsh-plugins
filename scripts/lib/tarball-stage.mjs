#!/usr/bin/env node
// tarball-stage.mjs — dist-tgz/ 阶段目录的命名与清理规则。
//
// 为什么单独成模块：pack-local.mjs 是「一执行就整套打包」的顶层脚本（无法安全 import 进测试），
// 而这里的命名/清理规则必须可测——改 scope、升降版本都会让 dist-tgz/ 里新旧产物并列。

import { existsSync, readdirSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'

/**
 * npm 的 tarball 命名规则：@scope/name -> scope-name-version.tgz。
 * （与 install-local.mjs 的 collectPackages 保持一致。）
 * @param {string} name - 包名（可带 scope）。
 * @param {string} version - 版本号。
 * @returns {string} tarball 文件名。
 */
export function tarballName(name, version) {
  return name.replace(/^@/, '').replace('/', '-') + '-' + version + '.tgz'
}

/**
 * 清点 dist-tgz/ 里的陈旧产物：能解析成「某个已发现包」、但文件名与当前包名/版本不符的 tarball。
 *
 * 为什么必须清：「dist-tgz/ 里有什么就装什么」是 pack-local + install-local 的约定；
 * 改 npm scope（@gif… → @sb…）之后旧 tarball 仍在，两个 scope 的同功能插件会被同时装进
 * profile ⇒ slot 与 bundle 双双重复。而 install-local 的残留自愈只看「文件是否存在」，
 * 文件还在就不摘除，所以必须在打包侧清掉。
 *
 * 只删能确认是本仓库产物的（前端任意 + `-<包目录名>-<版本>.tgz`，且版本段以数字开头）；
 * 命名解析不出来的文件一概不动。
 *
 * @param {string} stageDir - dist-tgz 绝对路径。
 * @param {{ name: string, pkgJson: { name: string, version: string } }[]} discovered - 已发现包。
 * @param {boolean} dryRun - 只清点不删除。
 * @returns {string[]} 陈旧 tarball 的文件名。
 */
export function pruneStaleTarballs(stageDir, discovered, dryRun) {
  if (!existsSync(stageDir)) return []
  const byDir = new Map(discovered.map((p) => [p.name, p]))
  const dirs = [...byDir.keys()].sort((a, b) => b.length - a.length) // 长目录名优先，避免前后缀混淆
  const removed = []
  for (const entry of readdirSync(stageDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.tgz')) continue
    for (const dir of dirs) {
      const pkg = byDir.get(dir)
      if (entry.name === tarballName(pkg.pkgJson.name, pkg.pkgJson.version)) break // 当前产物
      const suffix = '-' + dir + '-'
      const at = entry.name.lastIndexOf(suffix)
      if (at <= 0) continue
      // 后缀之后必须像版本号（数字开头），才算本仓库产物而非恰好同名的外部文件
      if (!/^\d[^/]*\.tgz$/.test(entry.name.slice(at + suffix.length))) continue
      removed.push(entry.name)
      if (!dryRun) unlinkSync(join(stageDir, entry.name))
      break
    }
  }
  return removed.sort()
}
