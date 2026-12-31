/** 启动与运行期诊断：缺失二进制引导、Windows DLL 初始化失败（0xC0000142）识别。 */

/** 0xC0000142（STATUS_DLL_INIT_FAILED）在 Node 中可能是有符号或无法有符号化前的数值。 */
const DLL_INIT_FAILURE_CODE = 0xc0000142

/** 提示段标识，用于避免同一 stderr 被重复追加。 */
export const DLL_INIT_HINT_MARKER = 'STATUS_DLL_INIT_FAILED (0xC0000142) was reported'

/** 缺失 Niubash 时给出可执行的安装/配置指引。 */
export function niuNotFoundMessage(searched: readonly string[], configured?: string): string {
  const configuredLine =
    configured !== undefined && configured.length > 0 ? `Configured niuPath: ${configured}\n` : ''
  const searchedLine = searched.length > 0 ? `Searched: ${searched.join(', ')}\n` : ''
  return (
    'dsh-shell-niu: cannot find the Niubash executable (niu.exe / niu).\n' +
    configuredLine +
    searchedLine +
    'Install Niubash and retry:\n' +
    '  winget install -e Unixwin.Niubash\n' +
    '  scoop bucket add unixwin https://github.com/unixwin/scoop-unixwin && scoop install niubash\n' +
    'Or download an installer from https://github.com/unixwin/niubash/releases, then set the plugin config option "niuPath" to the full path of niu.exe (or add the Niubash install directory to PATH).'
  )
}

/** 判断退出码或诊断文本是否命中 0xC0000142 / STATUS_DLL_INIT_FAILED。 */
export function isDllInitFailure(...inputs: Array<string | number | null | undefined>): boolean {
  for (const input of inputs) {
    if (typeof input === 'number') {
      if (input >>> 0 === DLL_INIT_FAILURE_CODE) return true
      continue
    }
    if (
      typeof input === 'string' &&
      /0xc0000142|status_dll_init_failed|-1073741502|3221225794/i.test(input)
    ) {
      return true
    }
  }
  return false
}

/** 针对 Windows ACL 受限令牌下 DLL 初始化失败的排查建议。 */
export function dllInitHint(): string {
  return (
    `[dsh-shell-niu] ${DLL_INIT_HINT_MARKER} while starting Niubash under process confinement.\n` +
    'This usually means the confined token could not initialize a DLL (often an ACL/read/execute problem). Check:\n' +
    '  1. The Niubash install directory and its winuxcmd\\bin companion directory are readable and executable by the DSH sandbox restricted token and its keep-alive groups.\n' +
    '  2. Do not launch the confined shell through console isolation (CREATE_NO_WINDOW or CREATE_NEW_CONSOLE); that makes DLL initialization fail with 0xC0000142.\n' +
    '  3. Run `niu --version` in a normal terminal, then check the DSH Windows ACL diagnostics if it works there; see @deepseek-ai/dsh-sandbox-windows-acl README.'
  )
}
