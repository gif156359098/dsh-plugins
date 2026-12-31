import { describe, expect, it } from 'vitest'
import * as entry from '../src/index.js'

describe('Host 入口导出面', () => {
  it('只导出服务类、必要错误类与类型，不重导出内部辅助函数', () => {
    expect(Object.keys(entry).sort()).toEqual(['NiuNotFoundError', 'NiuSandboxExecutor', 'default'])
    expect(entry.default).toBe(entry.NiuSandboxExecutor)
    for (const internal of [
      'NiuConfigSchema',
      'buildChildPath',
      'companionDirsFor',
      'detectNiu',
      'readEnvValue',
      'splitPathList',
      'withPath',
      'isDllInitFailure',
      'dllInitHint',
      'niuNotFoundMessage',
    ]) {
      expect(internal in entry).toBe(false)
    }
  })
})
