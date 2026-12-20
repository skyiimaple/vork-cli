import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'

const currentDir = path.dirname(fileURLToPath(import.meta.url))
const cliPath = path.resolve(currentDir, '../src/index.js')

function git(args: string[], cwd: string) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' })
  if (result.status !== 0) {
    throw new Error(`git ${args.join(' ')} 失败: ${result.stderr || result.stdout}`)
  }
  return result
}

function runCli(args: string[], cwd: string) {
  return spawnSync(process.execPath, [cliPath, ...args], { cwd, encoding: 'utf8' })
}

test('merge-to 合并成功后把目标分支推送到本地远程', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'vcli-mergeto-'))
  const remote = path.join(root, 'remote.git')
  const work = path.join(root, 'work')

  try {
    // 使用本地裸仓库充当远程，绝不触碰真实远程
    git(['init', '--bare', '-b', 'main', remote], root)
    git(['clone', remote, work], root)
    git(['config', 'user.email', 'tester@example.com'], work)
    git(['config', 'user.name', 'tester'], work)

    // main 初始提交并推送
    writeFileSync(path.join(work, 'a.txt'), 'a')
    git(['add', '.'], work)
    git(['commit', '-m', 'chore: init'], work)
    git(['push', 'origin', 'main'], work)

    // feature 分支新增提交
    git(['checkout', '-b', 'feature'], work)
    writeFileSync(path.join(work, 'b.txt'), 'b')
    git(['add', '.'], work)
    git(['commit', '-m', 'feat: 增加 b'], work)
    const featureSha = git(['rev-parse', 'HEAD'], work).stdout.trim()

    // 执行 merge-to main
    const result = runCli(['git', 'merge-to', 'main'], work)
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`)

    // 合并后应切回 feature 分支
    assert.equal(git(['rev-parse', '--abbrev-ref', 'HEAD'], work).stdout.trim(), 'feature')

    // 本地 main 应包含合并结果
    assert.equal(git(['rev-parse', 'main'], work).stdout.trim(), featureSha)

    // 远程 main 应已被推送更新（核心断言）
    assert.equal(git(['rev-parse', 'main'], remote).stdout.trim(), featureSha)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
