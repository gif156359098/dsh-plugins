// Idempotent, self-repairing marker-guarded patch adding the usage.summary RPC
// to the installed dsh CLI (host-apiproxy dispatch + client-connection stub).
// It is safe to run repeatedly: any previously injected marker blocks (even a
// malformed earlier injection) are stripped first, then the injections are
// applied fresh, so the result is always the canonical patch.
// Usage:
//   node scripts/patch-cli-usage-rpc.mjs            # patch the real CLI
import { readFileSync, writeFileSync, existsSync } from "node:fs"
import { createRequire } from "node:module"
import { pathToFileURL } from "node:url"

const BEGIN_HOST = "/* dsh-usage-stats:begin */"
const END_HOST = "/* dsh-usage-stats:end */"
const BEGIN_CLIENT = "/* dsh-usage-stats:begin */"
const END_CLIENT = "/* dsh-usage-stats:end */"

const HOST_DOMAIN =
  BEGIN_HOST +
  "\n\tusage: {\n\t\tsummary: async (request) => {\n\t\t\tlet svc;\n\t\t\ttry { svc = ctx.get(\"usageStats\") } catch { svc = undefined }\n\t\t\tif (svc === undefined || svc.summary === undefined) {\n\t\t\t\treturn { rpcId: request.rpcId, result: { ok: false, error: { code: \"usage-stats-unavailable\", message: \"dsh-usage-stats host plugin not loaded\", details: {} } } }\n\t\t\t}\n\t\t\tconst value = await svc.summary(request.payload ?? {})\n\t\t\treturn ok(request, value)\n\t\t}\n\t},\n" +
  END_HOST

const HOST_ROUTE =
  BEGIN_HOST +
  "\n\t\"usage.summary\": {\n\t\tschema: { safeParse: (v) => {\n\t\t\tconst value = v ?? { range: \"today\" }\n\t\t\tif (typeof value !== \"object\" || value === null) return { success: false, error: { issues: [{ message: \"payload must be an object\" }] } }\n\t\t\tconst range = value.range ?? \"today\"\n\t\t\tif ([\"today\", \"7d\", \"30d\", \"all\"].includes(range)) return { success: true, data: { range } }\n\t\t\treturn { success: false, error: { issues: [{ message: \"invalid range\" }] } }\n\t\t} },\n\t\tinvoke: (api, r) => api.usage.summary(r)\n\t},\n" +
  END_HOST

const CLIENT_STUB =
  BEGIN_CLIENT +
  "\n\t\t\tusage = {\n\t\t\t\tsummary: (payload, signal) => this.callUnary(\"usage.summary\", payload, signal)\n\t\t\t};\n" +
  END_CLIENT


// The web carrier dispatches unary routes against the ApiProxyService
// instance (ctx.apiProxy), whose constructor copies only a fixed whitelist of
// domains from createApiProxy's result. Without this member, api.usage is
// undefined at dispatch time and every usage.summary call crashes the route
// invoke with a TypeError (HTTP 500 "handler failure").
const HOST_SERVICE_MEMBER =
  BEGIN_HOST +
  "\n\t\tthis.usage = api.usage;\n" +
  END_HOST

// callUnary parses ok:true values against UNARY_VALUE_SCHEMAS[method] (no
// catch-all); without a row for usage.summary the success path would throw
// undefined.parse. Inject a permissive passthrough schema.
const CLIENT_VALUE_SCHEMA =
  BEGIN_CLIENT +
  "\n\t\"usage.summary\": { parse: (v) => v },\n" +
  END_CLIENT

export function markerBlocks(text) {
  return { host: text.split(BEGIN_HOST).length - 1, client: text.split(BEGIN_CLIENT).length - 1 }
}

/** Remove every marker-guarded block (begin..end inclusive) from text. */
export function stripMarkers(text) {
  let out = text
  let at = out.indexOf(BEGIN_HOST)
  while (at >= 0) {
    const close = out.indexOf(END_HOST, at + BEGIN_HOST.length)
    if (close < 0) throw new Error("unbalanced marker block: missing " + END_HOST)
    out = out.slice(0, at) + out.slice(close + END_HOST.length)
    at = out.indexOf(BEGIN_HOST)
  }
  return out
}

/**
 * Insert `block` relative to `anchor`. place "before" puts the block before
 * the anchor line (used for object properties), "after" right after it (used
 * for the UNARY_ROUTES table, whose entries must sit INSIDE the literal).
 * Returns false when `guard` is already present.
 */
function insertAt(file, anchor, block, guard, place) {
  let src = readFileSync(file, "utf8")
  if (src.includes(guard)) return false
  const at = src.indexOf(anchor)
  if (at < 0) throw new Error("anchor not found in " + file + ": " + JSON.stringify(anchor))
  const pos = place === "after" ? at + anchor.length : at
  writeFileSync(file, src.slice(0, pos) + block + src.slice(pos))
  return true
}

export function applyPatches(paths) {
  // Self-repair: strip any previous (possibly malformed) marker blocks first,
  // so re-runs converge to the canonical patch instead of layering on top of
  // an earlier bad injection.
  writeFileSync(paths.host, stripMarkers(readFileSync(paths.host, "utf8")))
  writeFileSync(paths.client, stripMarkers(readFileSync(paths.client, "utf8")))
  const host = insertAt(paths.host, "\tsessions: {", HOST_DOMAIN, BEGIN_HOST + "\n\tusage: {", "before")
  const hostRoute = insertAt(paths.host, "const UNARY_ROUTES = {", HOST_ROUTE, BEGIN_HOST + "\n\t\"usage.summary\": {", "after")
  const serviceMember = insertAt(paths.host, "\t\tthis.respond = api.respond.bind(api);", HOST_SERVICE_MEMBER, BEGIN_HOST + "\n\t\tthis.usage = api.usage;", "after")
  const client = insertAt(paths.client, "\t\t\tsessions = {", CLIENT_STUB, BEGIN_CLIENT + "\n\t\t\tusage = {", "before")
  const valueSchema = insertAt(paths.client, "const UNARY_VALUE_SCHEMAS = {", CLIENT_VALUE_SCHEMA, BEGIN_CLIENT + "\n\t\"usage.summary\": { parse", "after")
  return { host: host || hostRoute || serviceMember, client: client || valueSchema }
}

// Fall back to the known global-install location when the bundles are not
// resolvable from this repo (e.g. npm global install with no local node_modules).
const FALLBACKS = {
  "@deepseek-ai/dsh-host-apiproxy": "C:/Users/tester\\AppData\\Roaming\\npm\\node_modules\\@deepseek-ai\\dsh\\node_modules\\@deepseek-ai\\dsh-host-apiproxy\\lib\\index.js",
  "@deepseek-ai/dsh-client-connection": "C:/Users/tester\\AppData\\Roaming\\npm\\node_modules\\@deepseek-ai\\dsh\\node_modules\\@deepseek-ai\\dsh-client-connection\\lib\\client.js"
}

function resolveFile(pkgName, rel) {
  const require = createRequire(import.meta.url)
  let pkgPath
  try {
    pkgPath = require.resolve(pkgName + "/package.json")
  } catch {
    const fb = FALLBACKS[pkgName]
    return fb !== undefined && existsSync(fb) ? fb : null
  }
  const file = pkgPath.replace(/package\.json$/, rel)
  return existsSync(file) ? file : null
}

// Only patch the real CLI when this module is executed directly; importing it
// (as the test script does) must be side-effect free. --test is kept for
// compatibility as an explicit opt-out.
const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href

if (process.argv[2] !== "--test" && isMain) {
  const host = resolveFile("@deepseek-ai/dsh-host-apiproxy", "lib/index.js")
  const client = resolveFile("@deepseek-ai/dsh-client-connection", "lib/client.js")
  if (!host || !client) {
    console.error("Cannot resolve the installed dsh bundles — is the dsh CLI installed?")
    process.exit(1)
  }
  try {
    const res = applyPatches({ host, client })
    console.log(res.host ? "patched host-apiproxy (usage domain + route + apiProxy member)" : "host-apiproxy already patched")
    console.log(res.client ? "patched client-connection (usage stub)" : "client-connection already patched")
    console.log("NOTE: restart dsh web for the change to take effect.")
  } catch (err) {
    console.error("patch failed:", err.message)
    process.exit(1)
  }
}