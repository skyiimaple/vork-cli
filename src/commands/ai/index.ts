import type { Command } from 'commander'
import * as readline from 'node:readline/promises'
import path from 'node:path'
import chalk from 'chalk'
import inquirer from 'inquirer'
import type { CommandModule } from '../../types/index.js'
import { getConfigPaths } from '../../config/paths.js'
import { maskConfig } from '../../config/schema.js'
import { loadConfig, updateConfig } from '../../config/store.js'
import {
  DEFAULT_DEEPSEEK_MODEL,
  createConversation,
  parseChatInput,
  renderMarkdown,
  resolveAiSettings,
  streamDeepSeekAnswer,
} from '../../services/ai.js'

interface AiOptions {
  model?: string
  system?: string
  raw?: boolean
}

function showThinking(): void {
  if (process.stdout.isTTY) process.stdout.write(chalk.dim('思考中…'))
}

function clearThinking(): void {
  if (process.stdout.isTTY) process.stdout.write('\r\x1b[2K')
}

function reportError(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error)
  console.error(chalk.red(`\nAI 请求失败: ${message}`))
  process.exitCode = 1
}

async function ask(questionParts: string[], options: AiOptions): Promise<void> {
  const question = questionParts.join(' ').trim()
  const conversation = createConversation(options.system)
  conversation.addUserMessage(question)

  try {
    if (!options.raw) showThinking()
    const answer = await streamDeepSeekAnswer({
      messages: conversation.messages,
      model: options.model ?? '',
      onToken: options.raw ? undefined : () => {},
    })
    if (options.raw) {
      process.stdout.write('\n')
    } else {
      clearThinking()
      console.log(renderMarkdown(answer))
    }
  } catch (error) {
    clearThinking()
    reportError(error)
  }
}

async function chat(options: AiOptions): Promise<void> {
  try {
    const settings = resolveAiSettings({ cliModel: options.model })
    await runChat(options, settings.model)
  } catch (error) {
    reportError(error)
  }
}

async function runChat(options: AiOptions, initialModel: string): Promise<void> {
  let model = initialModel
  const conversation = createConversation(options.system)
  const terminal = readline.createInterface({ input: process.stdin, output: process.stdout })

  console.log(chalk.cyan(`DeepSeek 连续对话已启动，当前模型: ${model}`))
  console.log(chalk.dim('使用 /model <名称> 切换模型，/exit 或 /quit 退出。'))

  try {
    while (true) {
      const input = await terminal.question(chalk.green('\n你: '))
      const parsed = parseChatInput(input)

      if (parsed.type === 'exit') break
      if (parsed.type === 'model') {
        model = parsed.model
        console.log(chalk.cyan(`已切换模型: ${model}`))
        continue
      }
      if (!parsed.content) continue

      conversation.addUserMessage(parsed.content)
      process.stdout.write('\n')
      if (options.raw) process.stdout.write(chalk.blue('AI: '))
      else showThinking()

      try {
        const answer = await streamDeepSeekAnswer({
          messages: conversation.messages,
          model,
          onToken: options.raw ? undefined : () => {},
        })
        conversation.addAssistantMessage(answer)
        if (options.raw) {
          process.stdout.write('\n')
        } else {
          clearThinking()
          console.log(`${chalk.blue('AI:')} ${renderMarkdown(answer)}`)
        }
      } catch (error) {
        clearThinking()
        conversation.messages.pop()
        reportError(error)
      }
    }
  } finally {
    terminal.close()
    console.log(chalk.dim('\n对话已结束。'))
  }
}

async function configure(): Promise<void> {
  const environment = { XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME }
  const globalPath = getConfigPaths({ env: environment }).global
  const current = loadConfig({ cwd: path.parse(globalPath).root, env: environment }).value
  const currentAi = current.ai
  const maskedAi = maskConfig(current).ai
  const answers = await inquirer.prompt([
    {
      type: 'password',
      name: 'apiKey',
      message: currentAi?.apiKey
        ? `请输入 DeepSeek API Key（当前 ${maskedAi?.apiKey}，留空保留）:`
        : '请输入 DeepSeek API Key:',
      mask: '*',
      validate: (value: string) => (value.trim() || currentAi?.apiKey ? true : 'API Key 不能为空'),
    },
    {
      type: 'input',
      name: 'model',
      message: '请输入默认模型:',
      default: currentAi?.model || DEFAULT_DEEPSEEK_MODEL,
      validate: (value: string) => (value.trim() ? true : '模型名称不能为空'),
    },
  ])

  const apiKey = answers.apiKey.trim() || currentAi?.apiKey
  if (!apiKey) throw new Error('API Key 不能为空')
  updateConfig('ai.apiKey', apiKey, 'global')
  updateConfig('ai.model', answers.model.trim(), 'global')
  console.log(chalk.green(`配置已保存到 ${globalPath}`))
  console.log(chalk.dim('配置文件权限为 0600，仅当前用户可读写。'))
}

const aiCommand: CommandModule = {
  register(program: Command) {
    const ai = program.command('ai').description('使用 DeepSeek 进行 AI 问答')

    ai.command('config').description('配置 DeepSeek API Key 和默认模型').action(configure)

    ai.command('ask')
      .description('进行一次问答')
      .argument('<question...>', '要询问的问题')
      .option('-m, --model <model>', 'DeepSeek 模型名称')
      .option('-s, --system <prompt>', '系统提示词')
      .option('--raw', '原样实时输出 Markdown，不进行终端格式化')
      .action(ask)

    ai.command('chat')
      .description('进入连续对话')
      .option('-m, --model <model>', 'DeepSeek 模型名称')
      .option('-s, --system <prompt>', '系统提示词')
      .option('--raw', '原样实时输出 Markdown，不进行终端格式化')
      .action(chat)
  },
}

export default aiCommand
