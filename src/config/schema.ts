export type ConfigKey = 'ai.apiKey' | 'ai.model' | 'ai.baseURL' | 'editor' | 'packageManager'
export type ConfigOrigin = 'default' | 'global' | 'project' | 'environment' | 'cli'

export interface VcliConfig {
  version: 1
  ai?: { apiKey?: string; model?: string; baseURL?: string }
  editor?: string
  packageManager?: 'npm' | 'pnpm' | 'yarn' | 'bun'
}

export interface ResolvedConfig {
  value: VcliConfig
  origins: Partial<Record<ConfigKey, ConfigOrigin>>
}

export const DEFAULT_CONFIG = {
  version: 1,
  ai: {
    model: 'deepseek-v4-flash',
    baseURL: 'https://api.deepseek.com',
  },
} as const satisfies VcliConfig

type ConfigValue = string

interface ConfigMetadata {
  readonly sensitive: boolean
  readonly parse: (value: unknown, key: ConfigKey) => ConfigValue
}

const PACKAGE_MANAGERS = ['npm', 'pnpm', 'yarn', 'bun'] as const

function requireNonEmptyString(value: unknown, key: ConfigKey): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`配置项 ${key} 必须是非空字符串`)
  }
  return value
}

function requireHttpUrl(value: unknown, key: ConfigKey): string {
  const url = requireNonEmptyString(value, key)
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error()
  } catch {
    throw new Error(`配置项 ${key} 必须是 HTTP(S) URL`)
  }
  return url
}

const CONFIG_METADATA: Record<ConfigKey, ConfigMetadata> = {
  'ai.apiKey': { sensitive: true, parse: requireNonEmptyString },
  'ai.model': { sensitive: false, parse: requireNonEmptyString },
  'ai.baseURL': { sensitive: false, parse: requireHttpUrl },
  editor: { sensitive: false, parse: requireNonEmptyString },
  packageManager: {
    sensitive: false,
    parse(value, key) {
      const parsed = requireNonEmptyString(value, key)
      if (!(PACKAGE_MANAGERS as readonly string[]).includes(parsed)) {
        throw new Error(`配置项 ${key} 必须是 ${PACKAGE_MANAGERS.join('、')} 之一`)
      }
      return parsed
    },
  },
}

export function assertConfigKey(key: string): asserts key is ConfigKey {
  if (!(key in CONFIG_METADATA)) {
    throw new Error(`未知配置项 ${key}；可用配置项：${Object.keys(CONFIG_METADATA).join('、')}`)
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function editDistance(left: string, right: string): number {
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index)
  for (let row = 1; row <= left.length; row += 1) {
    const current = [row]
    for (let column = 1; column <= right.length; column += 1) {
      current[column] = Math.min(
        current[column - 1] + 1,
        previous[column] + 1,
        previous[column - 1] + (left[row - 1] === right[column - 1] ? 0 : 1),
      )
    }
    previous = current
  }
  return previous[right.length]
}

function nearestKey(key: string): ConfigKey {
  return (Object.keys(CONFIG_METADATA) as ConfigKey[]).sort(
    (left, right) =>
      editDistance(key, left) - editDistance(key, right) || left.localeCompare(right),
  )[0]
}

function assertKnownKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  prefix = '',
): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      const dottedKey = `${prefix}${key}`
      throw new Error(`未知配置项 ${dottedKey}；你是否想要 ${nearestKey(dottedKey)}？`)
    }
  }
}

function parsedValue(key: ConfigKey, value: unknown): string {
  return CONFIG_METADATA[key].parse(value, key)
}

export function validateConfig(input: unknown, source: ConfigOrigin): VcliConfig {
  if (!isPlainObject(input)) throw new Error('配置必须是普通对象')
  assertKnownKeys(input, ['version', 'ai', 'editor', 'packageManager'])
  if (input.version !== 1) throw new Error('配置 version 必须是 1')

  const result: VcliConfig = { version: 1 }
  if ('editor' in input) result.editor = parsedValue('editor', input.editor)
  if ('packageManager' in input) {
    result.packageManager = parsedValue(
      'packageManager',
      input.packageManager,
    ) as VcliConfig['packageManager']
  }

  if ('ai' in input) {
    if (!isPlainObject(input.ai)) throw new Error('配置项 ai 必须是普通对象')
    assertKnownKeys(input.ai, ['apiKey', 'model', 'baseURL'], 'ai.')
    const ai: NonNullable<VcliConfig['ai']> = {}
    if ('apiKey' in input.ai) {
      if (source !== 'global' && source !== 'environment') {
        throw new Error('ai.apiKey 只能通过 --global 写入全局配置')
      }
      ai.apiKey = parsedValue('ai.apiKey', input.ai.apiKey)
    }
    if ('model' in input.ai) ai.model = parsedValue('ai.model', input.ai.model)
    if ('baseURL' in input.ai) ai.baseURL = parsedValue('ai.baseURL', input.ai.baseURL)
    if (Object.keys(ai).length > 0) result.ai = ai
  }
  return result
}

export function getConfigValue(config: VcliConfig, key: ConfigKey): string | undefined {
  if (key === 'editor' || key === 'packageManager') return config[key]
  const aiKey = key.slice(3) as keyof NonNullable<VcliConfig['ai']>
  return config.ai?.[aiKey]
}

export function setConfigValue(config: VcliConfig, key: ConfigKey, value: string): VcliConfig {
  const parsed = parsedValue(key, value)
  const result: VcliConfig = { ...config }
  if (config.ai) result.ai = { ...config.ai }
  if (key === 'editor') result.editor = parsed
  else if (key === 'packageManager') result.packageManager = parsed as VcliConfig['packageManager']
  else {
    const aiKey = key.slice(3) as keyof NonNullable<VcliConfig['ai']>
    result.ai = { ...result.ai, [aiKey]: parsed }
  }
  return result
}

export function unsetConfigValue(config: VcliConfig, key: ConfigKey): VcliConfig {
  const result: VcliConfig = { ...config }
  if (config.ai) result.ai = { ...config.ai }
  if (key === 'editor') delete result.editor
  else if (key === 'packageManager') delete result.packageManager
  else if (result.ai) {
    delete result.ai[key.slice(3) as keyof NonNullable<VcliConfig['ai']>]
    if (Object.keys(result.ai).length === 0) delete result.ai
  }
  return result
}

function mask(value: string): string {
  return value.length <= 4 ? '***' : `${value.slice(0, 2)}***${value.slice(-2)}`
}

export function maskConfig(config: VcliConfig): VcliConfig {
  const result: VcliConfig = { ...config }
  if (config.ai) result.ai = { ...config.ai }
  if (result.ai?.apiKey && CONFIG_METADATA['ai.apiKey'].sensitive) {
    result.ai.apiKey = mask(result.ai.apiKey)
  }
  return result
}

export function environmentOverlay(env: Record<string, string | undefined>): Partial<VcliConfig> {
  const ai: NonNullable<VcliConfig['ai']> = {}
  if (env.DEEPSEEK_API_KEY) ai.apiKey = parsedValue('ai.apiKey', env.DEEPSEEK_API_KEY)
  if (env.DEEPSEEK_MODEL) ai.model = parsedValue('ai.model', env.DEEPSEEK_MODEL)
  if (env.DEEPSEEK_BASE_URL) ai.baseURL = parsedValue('ai.baseURL', env.DEEPSEEK_BASE_URL)
  return Object.keys(ai).length === 0 ? {} : { ai }
}
