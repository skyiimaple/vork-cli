import { streamText, type ModelMessage } from 'ai'
import { createDeepSeek } from '@ai-sdk/deepseek'
import { Marked } from 'marked'
import { markedTerminal } from 'marked-terminal'
import { loadConfig } from '../config/store.js'
import { DEFAULT_CONFIG, type VcliConfig } from '../config/schema.js'

export type Environment = Record<string, string | undefined>

export const DEFAULT_DEEPSEEK_MODEL = DEFAULT_CONFIG.ai.model

const terminalMarkdown = new Marked(
  markedTerminal({
    reflowText: false,
    showSectionPrefix: false,
  }),
  {
    renderer: {
      // marked-terminal v7 does not descend into inline tokens nested in a
      // Marked v15 list item, so render those children explicitly.
      text(token) {
        return 'tokens' in token && token.tokens?.length
          ? this.parser.parseInline(token.tokens)
          : token.text
      },
    },
  },
)

export function renderMarkdown(markdown: string): string {
  return terminalMarkdown.parse(markdown, { async: false }).trimEnd()
}

export interface ResolveAiSettingsOptions {
  config?: VcliConfig
  env?: Environment
  cliModel?: string
}

export interface AiSettings {
  apiKey: string
  model: string
  baseURL: string
}

function missingApiKeyError(): Error {
  return new Error(
    [
      '未配置 DeepSeek API Key。',
      '',
      '请执行：',
      '  vcli ai config',
      '',
      '或者设置环境变量：',
      '  export DEEPSEEK_API_KEY="你的 API Key"',
      '',
      'API Key 可在 DeepSeek 开放平台创建。',
    ].join('\n'),
  )
}

export function resolveAiSettings(options: ResolveAiSettingsOptions = {}): AiSettings {
  const env = options.env ?? process.env
  const cliModel = options.cliModel?.trim()
  const config =
    options.config ??
    loadConfig({
      env,
      ...(cliModel ? { cli: { ai: { model: cliModel } } } : {}),
    }).value
  const apiKey = env.DEEPSEEK_API_KEY?.trim() || config.ai?.apiKey?.trim()
  if (!apiKey) {
    throw missingApiKeyError()
  }

  return {
    apiKey,
    model:
      cliModel || env.DEEPSEEK_MODEL?.trim() || config.ai?.model?.trim() || DEFAULT_DEEPSEEK_MODEL,
    baseURL:
      env.DEEPSEEK_BASE_URL?.trim() || config.ai?.baseURL?.trim() || DEFAULT_CONFIG.ai.baseURL,
  }
}

export function resolveModel(
  cliModel: string | undefined,
  env: Environment = process.env,
  config?: VcliConfig,
): string {
  const resolvedCliModel = cliModel?.trim()
  const resolvedConfig =
    config ??
    loadConfig({
      env,
      ...(resolvedCliModel ? { cli: { ai: { model: resolvedCliModel } } } : {}),
    }).value
  return (
    resolvedCliModel ||
    env.DEEPSEEK_MODEL?.trim() ||
    resolvedConfig.ai?.model?.trim() ||
    DEFAULT_DEEPSEEK_MODEL
  )
}

export function requireApiKey(env: Environment = process.env, config?: VcliConfig): string {
  return resolveAiSettings({ env, config }).apiKey
}

export type ChatInput =
  { type: 'exit' } | { type: 'model'; model: string } | { type: 'message'; content: string }

export function parseChatInput(input: string): ChatInput {
  const value = input.trim()
  if (value === '/exit' || value === '/quit') return { type: 'exit' }

  const modelMatch = value.match(/^\/model\s+(.+)$/)
  if (modelMatch) return { type: 'model', model: modelMatch[1].trim() }

  return { type: 'message', content: value }
}

export interface Conversation {
  readonly messages: ModelMessage[]
  addUserMessage(content: string): void
  addAssistantMessage(content: string): void
}

export function createConversation(system?: string): Conversation {
  const messages: ModelMessage[] = []
  if (system?.trim()) messages.push({ role: 'system', content: system.trim() })

  return {
    messages,
    addUserMessage(content: string) {
      messages.push({ role: 'user', content })
    },
    addAssistantMessage(content: string) {
      messages.push({ role: 'assistant', content })
    },
  }
}

export interface StreamDeepSeekOptions {
  messages: ModelMessage[]
  model: string
  env?: Environment
  onToken?: (token: string) => void
}

export async function consumeDeepSeekStream(
  stream: AsyncIterable<unknown>,
  onToken: (token: string) => void,
): Promise<string> {
  let answer = ''

  for await (const part of stream) {
    if (!part || typeof part !== 'object' || !('type' in part)) continue

    if (part.type === 'error') {
      const error = 'error' in part ? part.error : undefined
      throw error instanceof Error ? error : new Error(String(error ?? 'DeepSeek 流式请求失败'))
    }

    if (part.type === 'text-delta' && 'text' in part && typeof part.text === 'string') {
      answer += part.text
      onToken(part.text)
    }
  }

  return answer
}

export async function streamDeepSeekAnswer({
  messages,
  model,
  env = process.env,
  onToken = (token) => process.stdout.write(token),
}: StreamDeepSeekOptions): Promise<string> {
  const settings = resolveAiSettings({ env, cliModel: model })
  const provider = createDeepSeek({
    apiKey: settings.apiKey,
    baseURL: settings.baseURL,
  })
  const result = streamText({ model: provider(settings.model), messages })
  return consumeDeepSeekStream(result.fullStream, onToken)
}
