// 与 dsh-usage-stats/scripts/build.mjs 同构：server 入口 src/index.ts → lib/index.js；
// client 入口 src/client/index.ts → lib/client.js；platform web 默认 external react。
// Task 1 偏差：src/client/index.ts 尚未创建（Task 4+），缺失的入口跳过并警告，
// 保证 pnpm build 现在与后续任务均可独立运行。
import { build } from "esbuild"
import { existsSync } from "node:fs"

const common = {
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node20",
  sourcemap: true,
  external: ["react", "react-dom"],
  logLevel: "info",
}

if (existsSync("src/index.ts")) {
  await build({ ...common, entryPoints: ["src/index.ts"], outfile: "lib/index.js" })
} else {
  console.warn("[build] skip missing entry src/index.ts — lib/index.js not built")
}
if (existsSync("src/client/index.ts")) {
  await build({ ...common, entryPoints: ["src/client/index.ts"], outfile: "lib/client.js" })
} else {
  console.warn("[build] skip missing entry src/client/index.ts — lib/client.js not built")
}
