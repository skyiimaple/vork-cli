import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const currentDir = path.dirname(fileURLToPath(import.meta.url))
const cliPath = path.resolve(currentDir, '../src/index.js')

const START_MARKER = '# >>> vcli completion >>>'

interface RunOptions {
  home?: string
  shellEnv?: string
}

function runCli(args: string[], options: RunOptions = {}) {
  const baseEnv = { ...process.env }
  delete baseEnv.SHELL
  const env: Record<string, string> = { ...(baseEnv as Record<string, string>) }
  if (options.home) {
    env.HOME = options.home
    env.XDG_CONFIG_HOME = path.join(options.home, '.config')
  }
  if (options.shellEnv !== undefined) env.SHELL = options.shellEnv
  return spawnSync(process.execPath, [cliPath, ...args], { encoding: 'utf8', env })
}

function withHome(run: (home: string) => void): void {
  const home = mkdtempSync(path.join(tmpdir(), 'vcli-completion-cmd-'))
  try {
    run(home)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

test('completion <shell> 仅向标准输出打印当前命令树的脚本', () => {
  for (const [shell, marker] of [
    ['zsh', /#compdef vcli/],
    ['bash', /complete -F _vcli vcli/],
    ['fish', /complete -c vcli/],
  ] as const) {
    const result = runCli(['completion', shell])
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, marker)
    // 补全数据来自真实 Commander 命令树，应包含三个基础命令。
    for (const command of ['config', 'doctor', 'completion']) {
      assert.match(result.stdout, new RegExp(command), `${shell} 补全缺少 ${command}`)
    }
    // 脚本内容只写标准输出，诊断信息不得污染 stdout。
    assert.doesNotMatch(result.stdout, new RegExp(START_MARKER))
    assert.equal(result.stderr, '')
  }
})

test('completion install/uninstall 只改动临时 HOME 且可往返', () =>
  withHome((home) => {
    const scriptPath = path.join(home, '.config', 'vcli', 'completions', 'vcli.zsh')
    const startupPath = path.join(home, '.zshrc')

    const install = runCli(['completion', 'install', '--shell', 'zsh'], { home })
    assert.equal(install.status, 0, install.stderr)
    assert.equal(existsSync(scriptPath), true)
    assert.match(readFileSync(startupPath, 'utf8'), new RegExp(START_MARKER))
    assert.match(readFileSync(scriptPath, 'utf8'), /#compdef vcli/)

    const uninstall = runCli(['completion', 'uninstall', '--shell', 'zsh'], { home })
    assert.equal(uninstall.status, 0, uninstall.stderr)
    assert.equal(existsSync(scriptPath), false)
    assert.doesNotMatch(readFileSync(startupPath, 'utf8'), new RegExp(START_MARKER))
  }))

test('无法识别 Shell 且未指定 --shell 时安装失败并给出用法提示', () =>
  withHome((home) => {
    const result = runCli(['completion', 'install'], { home, shellEnv: '' })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /--shell zsh\|bash\|fish/)
    assert.equal(existsSync(path.join(home, '.zshrc')), false)
  }))
