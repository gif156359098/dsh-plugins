import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  buildChildPath,
  companionDirsFor,
  detectNiu,
  NiuNotFoundError,
  splitPathList,
  withPath,
} from '../src/detect.js'
import { DLL_INIT_HINT_MARKER, dllInitHint, isDllInitFailure } from '../src/diagnostics.js'

describe('detectNiu', () => {
  it('显式 niuPath 优先于 PATH 与常见安装路径', () => {
    const env = { PATH: 'C:\\tools\\bin', LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' }
    const files = new Set([
      'C:\\tools\\bin\\niu.exe',
      'D:\\custom\\niu.exe',
      'C:\\Users\\me\\AppData\\Local\\Programs\\Niubash\\niu.exe',
    ])
    const detected = detectNiu({
      platform: 'win32',
      env,
      niuPath: 'D:\\custom\\niu.exe',
      isFile: (path) => files.has(path),
      isDir: () => false,
    })
    expect(detected.path).toBe('D:\\custom\\niu.exe')
    expect(detected.source).toBe('config')
  })

  it('未配置 niuPath 时先查 PATH，并按 Windows 顺序寻找 niu.exe', () => {
    const env = {
      PATH: 'C:\\empty;C:\\first;C:\\second',
      LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local',
    }
    const detected = detectNiu({
      platform: 'win32',
      env,
      isFile: (path) => path === 'C:\\second\\niu.exe',
      isDir: () => false,
    })
    expect(detected.path).toBe('C:\\second\\niu.exe')
    expect(detected.source).toBe('path')
  })

  it('PATH 未命中时回退到 winget / per-user 安装路径并收集伴随目录', () => {
    const appDir = 'C:\\Users\\me\\AppData\\Local\\Programs\\Niubash'
    const env = { PATH: 'C:\\empty', LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' }
    const detected = detectNiu({
      platform: 'win32',
      env,
      isFile: (path) => path === join(appDir, 'niu.exe'),
      isDir: (path) => path === join(appDir, 'winuxcmd', 'bin') || path === appDir,
    })
    expect(detected.path).toBe(join(appDir, 'niu.exe'))
    expect(detected.source).toBe('common')
    expect(detected.companionDirs).toContain(appDir)
    expect(detected.companionDirs).toContain(join(appDir, 'winuxcmd', 'bin'))
  })

  it('显式 niuPath 缺失时抛错并给出安装/配置指引', () => {
    expect(() =>
      detectNiu({
        platform: 'win32',
        env: { PATH: 'C:\\empty' },
        niuPath: 'C:\\missing\\niu.exe',
        isFile: () => false,
        isDir: () => false,
      }),
    ).toThrowError(NiuNotFoundError)
    expect(() =>
      detectNiu({
        platform: 'win32',
        env: { PATH: 'C:\\empty' },
        niuPath: 'C:\\missing\\niu.exe',
        isFile: () => false,
        isDir: () => false,
      }),
    ).toThrow(/winget install -e Unixwin\.Niubash[\s\S]*scoop bucket add unixwin[\s\S]*niuPath/)
  })

  it('只给文件名时按该名字搜索 PATH', () => {
    const detected = detectNiu({
      platform: 'win32',
      env: { PATH: 'C:\\bin1;C:\\bin2' },
      niuPath: 'niu',
      isFile: (path) => path === 'C:\\bin2\\niu.exe',
      isDir: () => false,
    })
    expect(detected.path).toBe('C:\\bin2\\niu.exe')
    expect(detected.source).toBe('config')
  })

  it('POSIX 平台使用 / 分隔符并搜索常见目录', () => {
    const detected = detectNiu({
      platform: 'linux',
      env: { PATH: '/usr/local/bin:/usr/bin' },
      isFile: (path) => path === '/opt/homebrew/bin/niu',
      isDir: () => false,
    })
    expect(detected.path).toBe('/opt/homebrew/bin/niu')
    expect(detected.source).toBe('common')
  })

  it('全部未命中时抛出带 winget/scoop 指引的错误', () => {
    try {
      detectNiu({
        platform: 'win32',
        env: { PATH: 'C:\\empty', LOCALAPPDATA: 'C:\\local' },
        isFile: () => false,
        isDir: () => false,
      })
      throw new Error('expected throw')
    } catch (error) {
      expect(error).toBeInstanceOf(NiuNotFoundError)
      expect((error as Error).message).toContain('winget install -e Unixwin.Niubash')
      expect((error as Error).message).toContain('scoop install niubash')
      expect((error as Error).message).toContain('\\Programs\\Niubash\\niu.exe')
    }
  })
})

describe('PATH 组装', () => {
  it('splitPathList 去掉空项与 Windows 双引号', () => {
    expect(splitPathList('"C:\\a b";;C:\\c', 'win32')).toEqual(['C:\\a b', 'C:\\c'])
    expect(splitPathList('/usr/bin::/bin', 'linux')).toEqual(['/usr/bin', '/bin'])
  })

  it('buildChildPath 按 extra > 可执行文件/伴随目录 > basePath 排序并去重', () => {
    const path = buildChildPath({
      executable: 'C:\\app\\niu.exe',
      companionDirs: ['C:\\app\\winuxcmd\\bin'],
      extraEntries: ['C:\\extra', 'C:\\extra', ''],
      basePath: 'C:\\app;C:\\Windows',
      platform: 'win32',
    })
    expect(path.split(';')).toEqual([
      'C:\\extra',
      'C:\\app',
      'C:\\app\\winuxcmd\\bin',
      'C:\\Windows',
    ])
  })

  it('companionDirsFor 只收录存在的伴随目录', () => {
    const dirs = companionDirsFor(
      'C:\\app\\niu.exe',
      'win32',
      (path) => path === 'C:\\app\\winuxcmd\\bin',
    )
    expect(dirs).toEqual(['C:\\app', 'C:\\app\\winuxcmd\\bin'])
  })

  it('withPath 保留已有的 PATH 键名并去除重复的大小写变体', () => {
    const env = withPath({ Path: 'C:\\old', PATH: 'C:\\old2', FOO: 'bar' }, 'C:\\new', 'win32', {
      Path: 'C:\\ambient',
    })
    expect(env.FOO).toBe('bar')
    expect(env.Path).toBe('C:\\new')
    expect(Object.keys(env).filter((key) => key.toUpperCase() === 'PATH')).toHaveLength(1)
  })
})

describe('0xC0000142 诊断', () => {
  it('识别有符号/无符号退出码与 stderr 文本', () => {
    expect(isDllInitFailure(0xc0000142)).toBe(true)
    expect(isDllInitFailure(-1073741502)).toBe(true)
    expect(isDllInitFailure(3221225794)).toBe(true)
    expect(isDllInitFailure('STATUS_DLL_INIT_FAILED')).toBe(true)
    expect(isDllInitFailure('process exited with 0xC0000142')).toBe(true)
    expect(isDllInitFailure(1, 'normal failure')).toBe(false)
  })

  it('提示包含 ACL/DLL 排查步骤且 marker 稳定', () => {
    const hint = dllInitHint()
    expect(hint).toContain(DLL_INIT_HINT_MARKER)
    expect(hint).toContain('0xC0000142')
    expect(hint).toContain('ACL')
    expect(hint).toContain('CREATE_NO_WINDOW')
  })
})
