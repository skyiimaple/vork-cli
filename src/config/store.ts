import {
  chmodSync,
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import {
  DEFAULT_CONFIG,
  environmentOverlay,
  getConfigValue,
  setConfigValue,
  unsetConfigValue,
  validateConfig,
  type ConfigKey,
  type ConfigOrigin,
  type ResolvedConfig,
  type VcliConfig,
} from './schema.js'
import { getConfigPaths, type ConfigContext } from './paths.js'

export type ConfigScope = 'global' | 'local'

export interface FileOperations {
  renameSync(source: string, destination: string): void
}

const CONFIG_KEYS: readonly ConfigKey[] = [
  'ai.apiKey',
  'ai.model',
  'ai.baseURL',
  'editor',
  'packageManager',
]

const defaultFileOperations: FileOperations = { renameSync }

function configOriginForScope(scope: ConfigScope): ConfigOrigin {
  return scope === 'global' ? 'global' : 'project'
}

function parseConfigFile(file: string, origin: ConfigOrigin): VcliConfig | undefined {
  let source: string
  try {
    source = readFileSync(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }

  try {
    return validateConfig(JSON.parse(source), origin)
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new Error(`无法解析配置文件 ${file}: ${error.message}`)
    }
    throw error
  }
}

function applyLayer(
  current: VcliConfig,
  origins: ResolvedConfig['origins'],
  layer: VcliConfig,
  origin: ConfigOrigin,
): VcliConfig {
  let value = current
  for (const key of CONFIG_KEYS) {
    const item = getConfigValue(layer, key)
    if (item !== undefined) {
      value = setConfigValue(value, key, item)
      origins[key] = origin
    }
  }
  return value
}

function getWritePath(scope: ConfigScope, context: ConfigContext): string {
  const paths = getConfigPaths(context)
  if (scope === 'global') return paths.global
  if (!paths.project) throw new Error('本地配置需要在 Git 仓库中写入')
  return paths.project
}

export function loadConfig(context: ConfigContext = {}): ResolvedConfig {
  const paths = getConfigPaths(context)
  const origins: ResolvedConfig['origins'] = {}
  let value = applyLayer(
    { version: 1 },
    origins,
    validateConfig(DEFAULT_CONFIG, 'default'),
    'default',
  )

  const global = parseConfigFile(paths.global, 'global')
  const project = paths.project ? parseConfigFile(paths.project, 'project') : undefined
  if (global) value = applyLayer(value, origins, global, 'global')
  if (project) value = applyLayer(value, origins, project, 'project')

  const environment = environmentOverlay(context.env ?? process.env)
  if (Object.keys(environment).length > 0) {
    value = applyLayer(
      value,
      origins,
      validateConfig({ ...environment, version: 1 }, 'environment'),
      'environment',
    )
  }

  if (context.cli) {
    value = applyLayer(value, origins, validateConfig({ ...context.cli, version: 1 }, 'cli'), 'cli')
  }

  return { value, origins }
}

export function resolveWriteScope(
  context: ConfigContext,
  flags: { global?: boolean; local?: boolean },
): ConfigScope {
  if (flags.global && flags.local) throw new Error('不能同时使用 --global 和 --local')
  if (flags.global) return 'global'
  const hasProject = Boolean(getConfigPaths(context).project)
  if (flags.local) {
    if (!hasProject) throw new Error('本地配置需要在 Git 仓库中写入')
    return 'local'
  }
  return hasProject ? 'local' : 'global'
}

export function writeConfig(
  config: VcliConfig,
  scope: ConfigScope,
  context: ConfigContext = {},
  fileOperations: FileOperations = defaultFileOperations,
): void {
  const file = getWritePath(scope, context)
  const origin = configOriginForScope(scope)
  const normalized = validateConfig(config, origin)
  const directory = path.dirname(file)
  const temporary = path.join(directory, `.vcli-tmp-${process.pid}-${randomUUID()}`)
  const contents = `${JSON.stringify(normalized, null, 2)}\n`

  parseConfigFile(file, origin)
  mkdirSync(directory, { recursive: true, mode: scope === 'global' ? 0o700 : 0o755 })
  if (scope === 'global') chmodSync(directory, 0o700)

  try {
    const descriptor = openSync(temporary, 'wx', 0o600)
    try {
      writeFileSync(descriptor, contents, 'utf8')
      fsyncSync(descriptor)
    } finally {
      closeSync(descriptor)
    }
    chmodSync(temporary, 0o600)
    fileOperations.renameSync(temporary, file)
    if (scope === 'global') {
      chmodSync(file, 0o600)
      chmodSync(directory, 0o700)
    }
  } catch (error) {
    try {
      unlinkSync(temporary)
    } catch (cleanupError) {
      if ((cleanupError as NodeJS.ErrnoException).code !== 'ENOENT') {
        // Keep the original write failure as the useful error for callers.
      }
    }
    throw error
  }
}

export function updateConfig(
  key: ConfigKey,
  value: string | undefined,
  scope: ConfigScope,
  context: ConfigContext = {},
): void {
  const file = getWritePath(scope, context)
  const origin = configOriginForScope(scope)
  const current = parseConfigFile(file, origin) ?? { version: 1 }
  const next =
    value === undefined ? unsetConfigValue(current, key) : setConfigValue(current, key, value)
  writeConfig(next, scope, context)
}
