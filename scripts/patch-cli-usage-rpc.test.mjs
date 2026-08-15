// Usage: node scripts/patch-cli-usage-rpc.test.mjs
// Patches TEMP COPIES of the installed bundles and syntax-checks them.
import { mkdtempSync, rmSync, copyFileSync, readFileSync, writeFileSync, existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { applyPatches, markerBlocks } from "./patch-cli-usage-rpc.mjs"

const require = createRequire(import.meta.url)
// Try resolving the installed bundles from the repo first; fall back to the
// known global-install location so the test works on machines where the
// packages are not in the repo's own node_modules.
const FALLBACK_HOST = "C:/Users/tester\\AppData\\Roaming\\npm\\node_modules\\@deepseek-ai\\dsh\\node_modules\\@deepseek-ai\\dsh-host-apiproxy\\lib\\index.js"
const FALLBACK_CLIENT = "C:/Users/tester\\AppData\\Roaming\\npm\\node_modules\\@deepseek-ai\\dsh\\node_modules\\@deepseek-ai\\dsh-client-connection\\lib\\client.js"
const resolveBundle = (pkgName, rel, fallback) => {
  try {
    return require.resolve(pkgName + "/package.json").replace(/package\.json$/, rel)
  } catch {
    return fallback
  }
}
const hostFile = resolveBundle("@deepseek-ai/dsh-host-apiproxy", "lib/index.js", FALLBACK_HOST)
const clientFile = resolveBundle("@deepseek-ai/dsh-client-connection", "lib/client.js", FALLBACK_CLIENT)
if (!existsSync(hostFile) || !existsSync(clientFile)) {
  console.error("cannot locate the installed dsh bundles:\n  host:   " + hostFile + "\n  client: " + clientFile)
  console.error("is the dsh CLI installed?")
  process.exit(1)
}

// MARKER = the begin/end marker strings used by patch-cli-usage-rpc.mjs.
const MARKER_BEGIN = "/* dsh-usage-stats:begin */"
const MARKER_END = "/* dsh-usage-stats:end */"

// stripMarkers(text): remove every marker-guarded block from text, i.e. all
// text from each "/* dsh-usage-stats:begin */" through the next matching
// "/* dsh-usage-stats:end */" (inclusive). The host bundle can carry THREE
// blocks (usage domain + usage.summary route + ApiProxyService member) and
// the client bundle TWO; the
// loop handles any number. Used to reset the temp copies to a pristine state
// when the installed bundles are already patched, so the "first apply" below
// always exercises a genuine patch instead of a no-op.
function stripMarkers(text) {
  let out = text
  let at = out.indexOf(MARKER_BEGIN)
  while (at >= 0) {
    const close = out.indexOf(MARKER_END, at + MARKER_BEGIN.length)
    if (close < 0) throw new Error("unbalanced marker block: missing " + MARKER_END)
    out = out.slice(0, at) + out.slice(close + MARKER_END.length)
    at = out.indexOf(MARKER_BEGIN)
  }
  return out
}

const dir = mkdtempSync(join(tmpdir(), "usage-patch-test-"))
let failures = 0
const check = (name, ok, detail) => {
  console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " — " + detail : ""))
  if (!ok) failures += 1
}

try {
  const hostCopy = join(dir, "host.js")
  const clientCopy = join(dir, "client.js")
  copyFileSync(hostFile, hostCopy)
  copyFileSync(clientFile, clientCopy)

  // The installed bundles may already carry the markers (the patch was
  // applied to the real CLI during earlier debugging). Strip any pre-existing
  // marker blocks from the temp copies so the first apply below always starts
  // from pristine sources and reports a genuine patch.
  for (const [name, file] of [["host", hostCopy], ["client", clientCopy]]) {
    const text = readFileSync(file, "utf8")
    const blocks = markerBlocks(text).host // same marker string for host/client
    if (blocks > 0) {
      writeFileSync(file, stripMarkers(text))
      console.log("note: stripped " + blocks + " pre-existing marker block(s) from temp " + name + " copy")
    }
  }

  const first = applyPatches({ host: hostCopy, client: clientCopy })
  check("first apply reports both files patched", first.host && first.client, JSON.stringify(first))

  const hostText = readFileSync(hostCopy, "utf8")
  check("host has usage domain", hostText.includes("usage: {") && hostText.includes("usage.summary"), "")
  check("host markers present", markerBlocks(hostText).host === 3, "exactly three host blocks (domain + route + service member)")
  const respondAnchor = "\t\tthis.respond = api.respond.bind(api);"
  const memberIdx = hostText.indexOf("this.usage = api.usage;")
  check("host ApiProxyService copies the usage member", memberIdx > 0 && memberIdx > hostText.indexOf(respondAnchor), "this.usage = api.usage; after this.respond = api.respond.bind(api);")
  const superIdx = hostText.indexOf('super(ctx, "apiProxy")')
  check("host member anchored inside the gateway constructor", superIdx > 0 && memberIdx > superIdx && memberIdx < hostText.indexOf("//#endregion", superIdx), "this.usage = api.usage; after super(ctx, \"apiProxy\") and before the class end")
  const clientText = readFileSync(clientCopy, "utf8")
  check("client has usage stub", clientText.includes("usage.summary"), "")
  check("client markers present", markerBlocks(clientText).client === 2, "exactly two client blocks (stub + value schema)")

  const hostBefore = readFileSync(hostCopy, "utf8")
  const clientBefore = readFileSync(clientCopy, "utf8")
  applyPatches({ host: hostCopy, client: clientCopy })
  check("second apply leaves host content unchanged", readFileSync(hostCopy, "utf8") === hostBefore, "")
  check("second apply leaves client content unchanged", readFileSync(clientCopy, "utf8") === clientBefore, "")
  check("still exactly three host marker blocks", markerBlocks(readFileSync(hostCopy, "utf8")).host === 3, "")
  check("second apply keeps the ApiProxyService member", readFileSync(hostCopy, "utf8").includes("this.usage = api.usage;"), "")
  check("still exactly two client marker blocks", markerBlocks(readFileSync(clientCopy, "utf8")).client === 2, "")

  for (const [name, file] of [["host", hostCopy], ["client", clientCopy]]) {
    const res = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" })
    check(name + " passes node --check", res.status === 0, res.stderr || "")
  }
} finally {
  rmSync(dir, { recursive: true, force: true })
}

process.exit(failures === 0 ? 0 : 1)
