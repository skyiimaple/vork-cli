import type { Command } from 'commander'
import type { CommandModule } from '../../types/index.js'
import { assertConfigKey, getConfigValue, maskConfig, type ConfigKey } from '../../config/schema.js'
import { getConfigPaths } from '../../config/paths.js'
import { loadConfig, resolveWriteScope, updateConfig } from '../../config/store.js'

const CONFIG_KEYS: readonly ConfigKey[] = [
  'ai.apiKey',
  'ai.model',
  'ai.baseURL',
  'editor',
  'packageManager',
]

interface WriteOptions {
  global?: boolean
  local?: boolean
}

function reportError(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error)
  console.error(message)
  process.exitCode = 1
}

function withConfigKey(key: string, action: (configKey: ConfigKey) => void): void {
  try {
    assertConfigKey(key)
    action(key)
  } catch (error) {
    reportError(error)
  }
}

function list(showOrigin: boolean): void {
  try {
    const resolved = loadConfig()
    const masked = maskConfig(resolved.value)
    for (const key of CONFIG_KEYS) {
      const value = getConfigValue(masked, key)
      if (value === undefined) continue
      const origin = showOrigin ? ` (${resolved.origins[key] ?? 'default'})` : ''
      console.log(`${key}: ${value}${origin}`)
    }
  } catch (error) {
    reportError(error)
  }
}

function get(key: string): void {
  withConfigKey(key, (configKey) => {
    const resolved = loadConfig()
    const value = getConfigValue(maskConfig(resolved.value), configKey)
    if (value === undefined) throw new Error(`配置项 ${configKey} 未设置`)
    console.log(value)
  })
}

function set(key: string, value: string, options: WriteOptions): void {
  withConfigKey(key, (configKey) => {
    const scope = resolveWriteScope({}, options)
    updateConfig(configKey, value, scope)
    console.log(`已写入${scope === 'global' ? '全局' : '项目'}配置`)
  })
}

function unset(key: string, options: WriteOptions): void {
  withConfigKey(key, (configKey) => {
    const scope = resolveWriteScope({}, options)
    if (configKey === 'ai.apiKey' && scope !== 'global') {
      throw new Error('ai.apiKey 只能通过 --global 写入全局配置')
    }
    updateConfig(configKey, undefined, scope)
    console.log(`已从${scope === 'global' ? '全局' : '项目'}配置移除`)
  })
}

function printPaths(): void {
  try {
    const paths = getConfigPaths()
    console.log(`global: ${paths.global}`)
    console.log(`project: ${paths.project ?? '(none)'}`)
  } catch (error) {
    reportError(error)
  }
}

function formatParserError(message: string): string {
  const missingArgument = /^error: missing required argument '(.+)'/.exec(message.trim())
  if (missingArgument) return `配置命令缺少必填参数：${missingArgument[1]}。\n`
  return '配置命令参数错误。\n'
}

const configCommand: CommandModule = {
  register(program: Command) {
    const config = program.command('config').description('管理 vcli 配置')
    config
      .configureOutput({
        outputError: (message, write) => write(formatParserError(message)),
      })
      .showHelpAfterError('请运行 vcli config <command> --help 查看用法。')

    config
      .command('list')
      .option('--show-origin', '显示每项配置的来源')
      .action((options: { showOrigin?: boolean }) => list(Boolean(options.showOrigin)))
    config.command('get').argument('<key>', '配置键').action(get)
    config
      .command('set')
      .argument('<key>', '配置键')
      .argument('<value>', '配置值')
      .option('--global', '写入全局配置')
      .option('--local', '写入项目配置')
      .action(set)
    config
      .command('unset')
      .argument('<key>', '配置键')
      .option('--global', '写入全局配置')
      .option('--local', '写入项目配置')
      .action(unset)
    config.command('path').action(printPaths)
  },
}

export default configCommand
