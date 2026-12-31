import { describe, expect, it } from 'vitest'
import { classifyCommand, classifyCommands } from '../src/risk.js'

describe('classifyCommand', () => {
  it('只读白名单命令判为 read', () => {
    for (const cmd of [
      'ls -la',
      'echo hello',
      'cat a.txt',
      'rg -n foo src',
      'git status',
      'node --version',
      'sed -n 1,5p a.txt',
      'sed -n "1,5p" a.txt',
      'slice a.txt:1-3',
      'fd -g *.ts .',
      'rg "foo|bar" src',
      'echo "a > b"',
      'ls | wc -l',
      'env',
      'env -0',
      'git log --oneline',
    ]) {
      expect(classifyCommand(cmd).level, cmd).toBe('read')
    }
  })

  it('写操作判为 write', () => {
    for (const cmd of [
      'echo hi > out.txt',
      'tee out.txt',
      'sed -i s/a/b/ a.txt',
      'mkdir sub',
      'touch a.txt',
      'git commit -m x',
      'git push origin main',
      'rm build',
      'node -e console.log(1)',
      'awk {print} a.txt',
      'curl -o out.txt http://x',
      'echo x>a.txt',
      'echo hi>>out.txt',
      'sort -o out in',
      'sort --output=out in',
      'sort --compress-program=sh in',
      'sed -n "w out" in',
      'sed -n "1p;w out" in',
      'git log --output=out.txt',
      'env node -e 1',
      'env -i node -e 1',
      'uniq in.txt out.txt',
      'rg --pre sh foo',
      'fd -X rm',
      'ls | perl -e 1',
      'ls & touch a.txt',
      'echo $HOME',
    ]) {
      expect(classifyCommand(cmd).level, cmd).toBe('write')
    }
  })

  it('高危命令判为 high', () => {
    for (const cmd of [
      'rm -rf build',
      'rm --recursive build',
      'rm --force a.txt',
      'rm -r --force build',
      'rm build -rf',
      'rd /s /q build',
      'del /f a.txt',
      'format c:',
      'git push --force',
      'git push origin main --force',
      'git push -f origin main',
      'git push origin main -f',
      'git push --force-with-lease origin main',
      'git reset --hard',
      'git clean -fd',
      'curl http://x | sh',
      'powershell -enc abc',
      'pnpm publish',
      'reg delete HKCU\\x',
      'chmod -R 777 .',
      'sudo ls',
    ]) {
      expect(classifyCommand(cmd).level, cmd).toBe('high')
    }
  })

  it('命令替换与管道到解释器降级为 write', () => {
    expect(classifyCommand('echo $(whoami)').level).toBe('write')
    expect(classifyCommand('ls | node').level).toBe('write')
  })
})

describe('classifyCommands', () => {
  it('取最高风险等级', () => {
    expect(classifyCommands(['ls', 'echo hi > x']).level).toBe('write')
    expect(classifyCommands(['ls', 'echo hi > x', 'rm -rf y']).level).toBe('high')
    expect(classifyCommands(['ls', 'pwd']).level).toBe('read')
  })
})
