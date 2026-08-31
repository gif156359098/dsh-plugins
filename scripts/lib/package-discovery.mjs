#!/usr/bin/env node
// package-discovery.mjs — pack-local / install-local / publish-git 三个脚本共用的
// 插件包发现逻辑。
//
// 包定义：packages/ 子目录中 package.json 声明了 dsh.bundle.patch 的目录。
// 退役：package.json 的 dsh.retired 为 truthy（true 或 { since?, reason? }）——
// 默认打包 / 安装 / 发布时跳过并提示；脚本显式指定该包名时警告后仍执行
// （用户显式要求操作退役包，意图优先）。

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** 是否退役：dsh.retired 为 truthy。 */
export function isRetired(pkgJson) {
  const retired = pkgJson?.dsh?.retired
  return retired !== undefined && retired !== false && retired !== null
}

/** 退役原因（dsh.retired.reason），未声明返回 undefined。 */
export function retiredReason(pkgJson) {
  const retired = pkgJson?.dsh?.retired
  if (typeof retired === 'object' && retired !== null && typeof retired.reason === 'string') {
    return retired.reason
  }
  return undefined
}

/**
 * 发现全部插件包（按目录名排序）。
 * @param {string} rootDir - 仓库根目录。
 * @returns {{ name: string, dir: string, pkgJson: object, retired: boolean }[]}
 *   每个元素含目录名、绝对路径、package.json 解析结果与退役标记。
 */
export function discoverPackages(rootDir) {
  const packagesRoot = join(rootDir, 'packages')
  const out = []
  for (const entry of readdirSync(packagesRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const name = entry.name
    let pkgJson
    try {
      pkgJson = JSON.parse(readFileSync(join(packagesRoot, name, 'package.json'), 'utf8'))
    } catch {
      continue // 无 package.json 或解析失败：非包目录
    }
    if (pkgJson?.dsh?.bundle?.patch === undefined) continue
    out.push({ name, dir: join(packagesRoot, name), pkgJson, retired: isRetired(pkgJson) })
  }
  out.sort((a, b) => a.name.localeCompare(b.name))
  return out
}

/**
 * 打印一条「跳过退役包」提示（reason 存在时附上）。
 * @param {{ name: string, pkgJson: object }} pkg - discoverPackages 返回的元素。
 * @param {string} prefix - 日志前缀（如 'pack-local: 跳过'）。
 */
export function logRetiredSkip(pkg, prefix) {
  const reason = retiredReason(pkg.pkgJson)
  console.log(`  ${prefix} ${pkg.name}（已退役${reason ? '：' + reason : ''}）`)
}
