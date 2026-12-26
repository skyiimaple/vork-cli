import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import inquirer from 'inquirer'
import packageJson from '../package.json' with { type: 'json' }
import { createProgram } from '../src/program.js'

const currentDir = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = /(?:^|[\\/])dist[\\/]test$/.test(currentDir)
  ? path.resolve(currentDir, '../..')
  : path.resolve(currentDir, '..')
const cliPath = path.resolve(currentDir, '../src/index.js')

const oldNameAllowlist = new Set([
  'src/scripts/migrate-scli.ts',
  'test/migration.test.ts',
  'test/cli.test.ts',
  'docs/superpowers/specs/2026-09-15-vork-cli-foundation-design.md',
  'docs/superpowers/plans/2026-09-15-vork-cli-foundation.md',
  'package.json',
])

function runCli(args: string[]) {
  const envWithoutDeepSeekSettings = { ...process.env }
  delete envWithoutDeepSeekSettings.DEEPSEEK_API_KEY
  delete envWithoutDeepSeekSettings.DEEPSEEK_MODEL
  delete envWithoutDeepSeekSettings.DEEPSEEK_BASE_URL
  return spawnSync(process.execPath, [cliPath, ...args], {
    encoding: 'utf8',
    env: {
      ...envWithoutDeepSeekSettings,
      XDG_CONFIG_HOME: path.join(tmpdir(), `vcli-cli-test-${process.pid}`),
    },
  })
}

test('包只公开 vcli 可执行命令', () => {
  assert.deepEqual(packageJson.bin, { vcli: 'dist/src/index.js' })
  assert.equal(packageJson.name, '@vorkkit/cli')
})

test('程序树使用 vcli 且保留现有命令', async () => {
  const program = await createProgram()
  assert.equal(program.name(), 'vcli')
  assert.deepEqual(program.commands.map((command) => command.name()).sort(), [
    'ai',
    'completion',
    'config',
    'create',
    'doctor',
    'git',
    'hello',
    'tools',
  ])
})

test('顶层帮助使用 vcli 作为命令名', () => {
  const result = runCli(['--help'])
  assert.equal(result.status, 0)
  assert.match(result.stdout, /^Usage: vcli/m)
})

test('顶层帮助公开全部基础命令与现有命令', () => {
  const result = runCli(['--help'])
  assert.equal(result.status, 0)
  for (const command of ['ai', 'create', 'git', 'hello', 'config', 'doctor', 'completion']) {
    assert.match(result.stdout, new RegExp(command))
  }
})

test('产品文件中不残留旧的 scli 或 shrimp-cli 标识', () => {
  const roots = ['src', 'test', 'README.md', 'package.json', 'docs']
  const hits: string[] = []

  const visit = (relativePath: string): void => {
    const absolute = path.join(repoRoot, relativePath)
    const stats = statSync(absolute)
    if (stats.isDirectory()) {
      for (const entry of readdirSync(absolute)) {
        if (entry === 'node_modules' || entry === 'dist') continue
        visit(path.join(relativePath, entry))
      }
      return
    }
    if (!/\.(ts|js|json|md)$/.test(relativePath)) return
    if (oldNameAllowlist.has(relativePath.split(path.sep).join('/'))) return
    const content = readFileSync(absolute, 'utf8')
    if (/\bscli\b|shrimp-cli/.test(content)) hits.push(relativePath)
  }

  for (const root of roots) visit(root)
  assert.deepEqual(hits, [])
})

test('ai 帮助公开单次问答和连续对话命令', () => {
  const result = runCli(['ai', '--help'])
  assert.equal(result.status, 0)
  assert.match(result.stdout, /ask/)
  assert.match(result.stdout, /chat/)
  assert.match(result.stdout, /config/)
})

test('ask 命令允许通过参数切换模型', () => {
  const result = runCli(['ai', 'ask', '--help'])
  assert.equal(result.status, 0)
  assert.match(result.stdout, /--model <model>/)
  assert.match(result.stdout, /--raw/)
})

test('chat 命令允许切换到原始流式输出', () => {
  const result = runCli(['ai', 'chat', '--help'])
  assert.equal(result.status, 0)
  assert.match(result.stdout, /--raw/)
})

test('chat 缺少 API Key 时在进入交互前失败', () => {
  const result = runCli(['ai', 'chat'])
  assert.equal(result.status, 1)
  assert.match(result.stderr, /DEEPSEEK_API_KEY/)
  assert.doesNotMatch(result.stdout, /连续对话已启动/)
})

test('ai config 将密钥和模型写入嵌套全局配置且不回显密钥', async () => {
  const configRoot = mkdtempSync(path.join(tmpdir(), 'vcli-ai-config-'))
  const apiKey = 'submitted-secret-key'
  const previousConfigHome = process.env.XDG_CONFIG_HOME
  const prompt = inquirer.prompt
  const log = console.log
  const output: string[] = []

  try {
    process.env.XDG_CONFIG_HOME = configRoot
    inquirer.prompt = (async () => ({
      apiKey,
      model: 'custom-model',
    })) as unknown as typeof inquirer.prompt
    console.log = (...values: unknown[]) => output.push(values.join(' '))
    const program = await createProgram()
    await program.parseAsync(['node', 'vcli', 'ai', 'config'])

    assert.deepEqual(
      JSON.parse(readFileSync(path.join(configRoot, 'vcli', 'config.json'), 'utf8')),
      {
        version: 1,
        ai: { apiKey, model: 'custom-model' },
      },
    )
    assert.doesNotMatch(output.join('\n'), new RegExp(apiKey))
  } finally {
    inquirer.prompt = prompt
    console.log = log
    if (previousConfigHome === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = previousConfigHome
    rmSync(configRoot, { recursive: true, force: true })
  }
})

test('环境变量已配置时损坏的无关配置目录不会作为回退读取', () => {
  const configRoot = mkdtempSync(path.join(tmpdir(), 'vcli-broken-config-'))
  mkdirSync(path.join(configRoot, 'other-tool'))
  writeFileSync(path.join(configRoot, 'other-tool', 'config.json'), '{broken json')

  try {
    const result = spawnSync(process.execPath, [cliPath, 'ai', 'chat'], {
      encoding: 'utf8',
      input: '/exit\n',
      env: {
        ...process.env,
        DEEPSEEK_API_KEY: 'env-key',
        DEEPSEEK_MODEL: 'deepseek-v4-flash',
        XDG_CONFIG_HOME: configRoot,
      },
    })

    assert.equal(result.status, 0)
    assert.match(result.stdout, /连续对话已启动/)
  } finally {
    rmSync(configRoot, { recursive: true, force: true })
  }
})
