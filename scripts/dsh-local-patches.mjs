#!/usr/bin/env node
/**
 * DSH 本地性能补丁（官方包直改）
 *
 * 背景：DSH 会话区没有做窗口化渲染，长会话的 DOM「元素数 × 嵌套深度」过大时，
 * 拖拽/滚动会让 Chromium 浏览器进程 UI 线程进入自我维持忙循环（整窗冻结 30–140 秒）。
 * 详见 docs/dsh-local-perf-patches.md。
 *
 * 用法：
 *   node scripts/dsh-local-patches.mjs --version         # 查看各补丁状态
 *   node scripts/dsh-local-patches.mjs --apply           # 应用全部补丁
 *   node scripts/dsh-local-patches.mjs --revert          # 全部还原为官方原样
 *   node scripts/dsh-local-patches.mjs --apply --page 20 # 指定会话可见窗口（默认 12 条）
 *   node scripts/dsh-local-patches.mjs --apply --only fold-unmount
 *
 * 修改的是 pnpm 全局 store 里的官方包；DSH 升级 / pnpm install 后会被覆盖，重跑 --apply 即可。
 * 每个被改文件都会备份到 ~/.dsh/patches/dsh-local-patches/<hash>.bak。
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createHash } from 'node:crypto'

const HOME = os.homedir()
const IS_WIN = process.platform === 'win32'
const GLOBAL_ROOTS = IS_WIN
  ? [path.join(HOME, 'AppData', 'Local', 'pnpm', 'global', 'v11')]
  : [
      path.join(HOME, '.local', 'share', 'pnpm', 'global', 'v11'),
      path.join(HOME, '.local', 'share', 'pnpm', 'global', 'v10'),
    ]
const PROFILE_ROOTS = [path.join(process.env.DSH_HOME || path.join(HOME, '.dsh'), 'profiles')]
const BAK_DIR = path.join(HOME, '.dsh', 'patches', 'dsh-local-patches')

const argv = process.argv.slice(2)
const has = (f) => argv.includes(f)
const arg = (f, d) => {
  const i = argv.indexOf(f)
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : d
}
const MODE = has('--revert') ? 'revert' : has('--version') ? 'version' : 'apply'
const PAGE = Number(arg('--page', 12))
const JUMP = Number(arg('--jump', 100))
const ONLY = arg('--only', null)

/** 在 pnpm store 与 profile 里找出某包的目标文件（去重） */
function locate(pkg, rel) {
  const out = []
  const push = (f) => {
    try {
      const r = fs.realpathSync(f)
      if (!out.includes(r)) out.push(r)
    } catch {
      // 路径不存在：官方包结构可能已变，交给调用方打印告警
    }
  }
  for (const root of GLOBAL_ROOTS) {
    if (!fs.existsSync(root)) continue
    for (const gen of fs.readdirSync(root)) {
      const pnpmDir = path.join(root, gen, 'node_modules', '.pnpm')
      if (!fs.existsSync(pnpmDir)) continue
      // pnpm 虚拟目录名会截断包名（@deepseek-ai+dsh-client-ui-_<hash>），不能按完整包名匹配；
      // 改为遍历全部目录并校验内层真实路径是否存在。
      for (const dir of fs.readdirSync(pnpmDir)) {
        if (!dir.startsWith('@deepseek-ai+')) continue
        push(path.join(pnpmDir, dir, 'node_modules', '@deepseek-ai', pkg, rel))
      }
    }
  }
  for (const proot of PROFILE_ROOTS) {
    if (!fs.existsSync(proot)) continue
    for (const prof of fs.readdirSync(proot)) {
      push(path.join(proot, prof, 'node_modules', '@deepseek-ai', pkg, rel))
    }
  }
  return out.filter((f) => fs.existsSync(f))
}

/** 在 [start, end) 标记之间做替换（用于区分同一文件里的不同函数） */
function replaceWithin(text, startMarker, endMarker, re, to) {
  const s = text.indexOf(startMarker)
  if (s < 0) return text
  const e = endMarker ? text.indexOf(endMarker, s) : text.length
  const head = text.slice(0, s)
  const body = text.slice(s, e < 0 ? text.length : e)
  const tail = e < 0 ? '' : text.slice(e)
  return head + body.replace(re, to) + tail
}

const PATCHES = [
  {
    id: 'session-window',
    title:
      '会话可见窗口：首次打开 ' +
      PAGE +
      ' 条 / 每次「加载更早」' +
      PAGE +
      ' 条 / 跳转回溯 ' +
      JUMP +
      ' 条（官方 50 / 50 / 200）',
    pkg: 'dsh-api-session-controller',
    rel: 'lib/client.js',
    effect: '直接决定会话区渲染多少内容，是降低 DOM 重量的第一杠杆',
    detect: (t) => {
      const n = /await events\.open\(\{ maxMessages: (\d+) \}\)/.exec(t)?.[1]
      if (n === undefined) return '未知'
      return Number(n) === PAGE ? '已打补丁(' + n + ')' : '官方原样(' + n + ')'
    },
    apply: (t) => {
      let out = t.replace(
        /await events\.open\(\{ maxMessages: \d+ \}\)/,
        'await events.open({ maxMessages: ' + PAGE + ' })',
      )
      out = replaceWithin(
        out,
        'async loadOlder()',
        '/** Jump loader',
        /(beforeSeq: this\.baseSeq,\s*)maxMessages: \d+/,
        '$1maxMessages: ' + PAGE,
      )
      out = replaceWithin(
        out,
        'loadThrough(seq) {',
        null,
        /(beforeSeq: this\.baseSeq, maxMessages: )\d+/,
        '$1' + JUMP,
      )
      return out
    },
    revert: (t) => {
      let out = t.replace(
        /await events\.open\(\{ maxMessages: \d+ \}\)/,
        'await events.open({ maxMessages: 50 })',
      )
      out = replaceWithin(
        out,
        'async loadOlder()',
        '/** Jump loader',
        /(beforeSeq: this\.baseSeq, maxMessages: )\d+/,
        '$150',
      )
      out = replaceWithin(
        out,
        'loadThrough(seq) {',
        null,
        /(beforeSeq: this\.baseSeq, maxMessages: )\d+/,
        '$1200',
      )
      return out
    },
  },
  {
    id: 'fold-gate',
    title: '折叠门控：移除「还有更早历史就不折叠」的一刀切条件',
    pkg: 'dsh-client-ui-chat',
    rel: 'lib/client.js',
    effect:
      '官方逻辑：historyIncomplete(=hasMore) 时 foldable=false → 思维链/工具行全部展开渲染。移除后长会话也能折叠',
    detect: (t) =>
      t.includes('&& processPresentation.turnClosed && !historyIncomplete;')
        ? '官方原样'
        : t.includes('&& processPresentation.turnClosed;')
          ? '已打补丁'
          : '未知',
    apply: (t) =>
      t.replace(
        '&& processPresentation.turnClosed && !historyIncomplete;',
        '&& processPresentation.turnClosed;',
      ),
    revert: (t) =>
      t.replace(
        '&& processPresentation.turnClosed;',
        '&& processPresentation.turnClosed && !historyIncomplete;',
      ),
  },
  {
    id: 'fold-unmount',
    title: '折叠改真卸载：折叠行的子树不渲染（官方只是 hidden="until-found"，节点仍在 DOM）',
    pkg: 'dsh-client-ui-chat',
    rel: 'lib/client.js',
    effect: '这是真正的性能杠杆：折叠掉的思维链/工具卡从 DOM 中消失，直接降低「元素数 × 深度」',
    detect: (t) => (t.includes('children: processHidden ? null :') ? '已打补丁' : '官方原样'),
    apply: (t) => {
      let out = t.replace(
        'children: renderSlot("conversation.chat.node", routedOwner, {',
        'children: processHidden ? null : renderSlot("conversation.chat.node", routedOwner, {',
      )
      out = replaceWithin(
        out,
        'function ProcessReasoning(',
        null,
        /(,\s*)children(\s*\n\s*\}\);)/,
        '$1children: hidden ? null : children$2',
      )
      return out
    },
    revert: (t) => {
      let out = t.replace(
        'children: processHidden ? null : renderSlot("conversation.chat.node", routedOwner, {',
        'children: renderSlot("conversation.chat.node", routedOwner, {',
      )
      out = replaceWithin(
        out,
        'function ProcessReasoning(',
        null,
        /(,\s*)children: hidden \? null : children(\s*\n\s*\}\);)/,
        '$1children$2',
      )
      return out
    },
  },
]

function backup(file) {
  fs.mkdirSync(BAK_DIR, { recursive: true })
  const key = createHash('sha256').update(fs.realpathSync(file)).digest('hex').slice(0, 12)
  const bak = path.join(BAK_DIR, key + '-' + path.basename(file) + '.bak')
  if (!fs.existsSync(bak)) fs.copyFileSync(file, bak)
  return bak
}

function write(file, text) {
  const tmp = file + '.tmp-' + process.pid
  fs.writeFileSync(tmp, text)
  fs.rmSync(file, { force: true })
  fs.renameSync(tmp, file)
}

function run() {
  const selected = ONLY ? PATCHES.filter((p) => p.id === ONLY) : PATCHES
  if (selected.length === 0) {
    console.log('未知补丁 id: ' + ONLY + '（可选: ' + PATCHES.map((p) => p.id).join(', ') + '）')
    process.exit(1)
  }
  for (const p of selected) {
    const files = locate(p.pkg, p.rel)
    console.log('\n【' + p.id + '】' + p.title)
    console.log('  ' + p.effect)
    if (files.length === 0) {
      console.log(
        '  ⚠ 没找到目标文件（' + p.pkg + '/' + p.rel + '）—— 官方包路径可能已变，请更新本脚本',
      )
      continue
    }
    for (const f of files) {
      const t = fs.readFileSync(f, 'utf8')
      const state = p.detect(t)
      if (MODE === 'version') {
        console.log('  ' + String(state) + '  ' + f)
        continue
      }
      if (MODE === 'apply' && String(state).startsWith('已打补丁')) {
        console.log('  已打补丁，跳过  ' + f)
        continue
      }
      const next = MODE === 'apply' ? p.apply(t) : p.revert(t)
      if (next === t) {
        console.log('  ⚠ 锚点未匹配（官方代码可能已变），未修改  ' + f)
        continue
      }
      const bak = backup(f)
      write(f, next)
      console.log('  ' + (MODE === 'apply' ? '已应用' : '已还原') + '  ' + f)
      console.log('     备份: ' + bak)
    }
  }
  if (MODE !== 'version') {
    console.log(
      '\n完成。刷新 DSH 页面（Ctrl+F5）后生效（客户端 bundle 按请求读取，无需重启服务）。',
    )
  }
}

run()
