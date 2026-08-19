// server 入口 src/index.ts → lib/index.js（node ESM，options 保持 Task 1 原样）；
// client 入口 src/client/index.tsx → lib/client.js：CJS bundle 包装进
// window.__ModuleLoader__.load({ id, factory }) —— dsh web 宿主加载 client 插件的
// 契约（与 dsh-turn-status/dsh-usage-stats 同构；裸 ESM 不会被加载，apply 永不执行）。
// Fix round 1：Task 4 已创建 src/client/index.tsx，两个入口都无条件构建。
import { build } from "esbuild"
import { readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs"

const pkg = JSON.parse(readFileSync("package.json", "utf8"))

// host half: node ESM（保持 as-is）
await build({
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node20",
  sourcemap: true,
  external: ["react", "react-dom"],
  logLevel: "info",
  entryPoints: ["src/index.ts"],
  outfile: "lib/index.js",
})

// client half: CJS bundle wrapped into the module-loader format
//（react / react/jsx-runtime 由 loader 的静态表解析，全部 external）
const raw = "lib/client.raw.js"
await build({
  bundle: true,
  format: "cjs",
  platform: "browser",
  target: "es2022",
  jsx: "automatic",
  sourcemap: true,
  external: ["@deepseek-ai/*", "react", "react/*", "react-dom", "react-dom/*"],
  logLevel: "info",
  entryPoints: ["src/client/index.tsx"],
  outfile: raw,
})
const code = readFileSync(raw, "utf8")
const map = readFileSync(raw + ".map", "utf8")
unlinkSync(raw)
renameSync(raw + ".map", "lib/client.js.map")
const wrapped = "window.__ModuleLoader__.load({\n\tid: " + JSON.stringify(pkg.name) + ",\n\tfactory: (require) => {\n\t\tvar module = { exports: {} };\n\t\tvar exports = module.exports;\n" + code + "\n\t\treturn module.exports;\n\t}\n});\n"
writeFileSync("lib/client.js", wrapped + "//# sourceMappingURL=client.js.map\n")
console.log("built lib/index.js + lib/client.js")
