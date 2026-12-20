import { chmodSync, existsSync, readdirSync, readFileSync, statSync, unlinkSync } from 'node:fs'
import path from 'node:path'
import { getConfigPaths, type ConfigContext, type ConfigPaths } from '../config/paths.js'
import { loadConfig } from '../config/store.js'
import type { ResolvedConfig, VcliConfig } from '../config/schema.js'

export type DoctorSeverity = 'pass' | 'warning' | 'failure'

export interface DoctorResult {
  id: string
  category: 'runtime' | 'configuration' | 'development' | 'ai' | 'shell'
  severity: DoctorSeverity
  message: string
  fixable: boolean
}

export interface ExecutableEntryInspection {
  entryPath?: string
  targetPath?: string
  currentBuildPath: string
}

export interface DoctorConfigResolution {
  paths: ConfigPaths
  config: ResolvedConfig
}

export interface DoctorDependencies {
  nodeVersion: string
  inspectExecutableEntry(): ExecutableEntryInspection
  cwd: string
  env: Record<string, string | undefined>
  commandExists(name: string): boolean
  getOriginUrl(cwd: string): string | undefined
  fetch: typeof globalThis.fetch
  completionStatus(shell: string): Promise<DoctorResult>
  resolveDoctorConfig?(context: ConfigContext): DoctorConfigResolution
}

export interface DoctorFixDependencies {
  fixConfigDirectoryMode?(directory: string): Promise<void> | void
  fixConfigFileMode?(file: string): Promise<void> | void
  cleanupVcliTempFiles?(directory: string): Promise<void> | void
  repairCompletion?(shell: string): Promise<void> | void
}

type DoctorDependenciesWithFixes = DoctorDependencies & DoctorFixDependencies

const SUPPORTED_SHELLS = new Set(['zsh', 'bash', 'fish'])
const PACKAGE_MANAGERS = ['npm', 'pnpm', 'yarn', 'bun'] as const
const FIXABLE_IDS = new Set([
  'configuration.global-config-directory-mode',
  'configuration.global-config-file-mode',
  'configuration.vcli-temp-files',
  'shell.completion',
])

function doctorResult(
  id: string,
  category: DoctorResult['category'],
  severity: DoctorSeverity,
  message: string,
  fixable = false,
): DoctorResult {
  return { id, category, severity, message, fixable }
}

function nodeMajor(version: string): number | undefined {
  const match = version.match(/^v?(\d+)/)
  return match ? Number(match[1]) : undefined
}

function shellFromEnvironment(env: DoctorDependencies['env']): string | undefined {
  const candidate = env.SHELL?.trim()
  if (!candidate) return undefined
  const shell = path.basename(candidate)
  return SUPPORTED_SHELLS.has(shell) ? shell : undefined
}

function configDirectoryExists(directory: string): boolean {
  try {
    return statSync(directory).isDirectory()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

function configFileExists(file: string): boolean {
  try {
    return statSync(file).isFile()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

function hasPrivateMode(file: string, expected: number): boolean {
  return (statSync(file).mode & 0o777) === expected
}

function hasSensitiveProjectKey(file: string): boolean {
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
    return (
      typeof parsed === 'object' &&
      parsed !== null &&
      'ai' in parsed &&
      typeof parsed.ai === 'object' &&
      parsed.ai !== null &&
      'apiKey' in parsed.ai
    )
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    return false
  }
}

function staleTempFiles(directory: string): string[] {
  try {
    return readdirSync(directory).filter((entry) => entry.startsWith('.vcli-tmp-'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
}

function fallbackConfigPaths(env: DoctorDependencies['env']): ConfigPaths | undefined {
  const configHome = env.XDG_CONFIG_HOME?.trim()
  if (!configHome) return undefined
  return { global: path.join(path.resolve(configHome), 'vcli', 'config.json') }
}

function redact(message: string, apiKey: string | undefined): string {
  return apiKey ? message.split(apiKey).join('***') : message
}

function redactResultMessages(
  results: DoctorResult[],
  secrets: Array<string | undefined>,
): DoctorResult[] {
  return results.map((result) => ({
    ...result,
    message: secrets.reduce<string>((message, secret) => redact(message, secret), result.message),
  }))
}

function errorMessage(error: unknown, apiKey: string | undefined): string {
  return redact(error instanceof Error ? error.message : String(error), apiKey)
}

function isNetworkWarning(error: unknown): boolean {
  const name = error instanceof Error ? error.name : ''
  const message = error instanceof Error ? error.message : String(error)
  return (
    name === 'TimeoutError' ||
    /abort|timeout|timed out|network|connect|econn|enotfound|dns|fetch failed/i.test(message)
  )
}

function resolvedAi(config: VcliConfig): { apiKey?: string; model?: string; baseURL?: string } {
  return {
    apiKey: config.ai?.apiKey,
    model: config.ai?.model,
    baseURL: config.ai?.baseURL,
  }
}

async function checkModels(
  deps: DoctorDependencies,
  settings: { apiKey: string; model?: string; baseURL?: string },
): Promise<DoctorResult> {
  if (!settings.model) {
    return doctorResult('ai.model', 'ai', 'failure', 'No AI model is configured.')
  }
  if (!settings.baseURL) {
    return doctorResult('ai.models-api', 'ai', 'failure', 'No AI base URL is configured.')
  }

  const endpoint = `${settings.baseURL.replace(/\/$/, '')}/models`
  try {
    const response = await deps.fetch(endpoint, {
      method: 'GET',
      headers: { Authorization: `Bearer ${settings.apiKey}` },
      signal: AbortSignal.timeout(5000),
    })
    if (response.status === 401 || response.status === 403) {
      return doctorResult(
        'ai.models-api',
        'ai',
        'failure',
        `AI authentication was rejected (${response.status}).`,
      )
    }
    if (!response.ok) {
      return doctorResult(
        'ai.models-api',
        'ai',
        'warning',
        `AI models endpoint returned HTTP ${response.status}.`,
      )
    }

    const body: unknown = await response.json()
    const models =
      typeof body === 'object' && body !== null && 'data' in body && Array.isArray(body.data)
        ? body.data
        : undefined
    if (!models) {
      return doctorResult(
        'ai.models-api',
        'ai',
        'failure',
        'AI models endpoint returned an invalid response.',
      )
    }
    const found = models.some(
      (model) =>
        typeof model === 'object' && model !== null && 'id' in model && model.id === settings.model,
    )
    return found
      ? doctorResult(
          'ai.models-api',
          'ai',
          'pass',
          `Configured AI model ${settings.model} is available.`,
        )
      : doctorResult(
          'ai.models-api',
          'ai',
          'failure',
          `Configured AI model ${settings.model} is unavailable.`,
        )
  } catch (error) {
    const detail = errorMessage(error, settings.apiKey)
    return doctorResult(
      'ai.models-api',
      'ai',
      isNetworkWarning(error) ? 'warning' : 'failure',
      `Unable to reach the AI models endpoint: ${detail}`,
    )
  }
}

export async function runDoctor(deps: DoctorDependencies): Promise<DoctorResult[]> {
  const results: DoctorResult[] = []
  const major = nodeMajor(deps.nodeVersion)
  results.push(
    major !== undefined && major >= 22
      ? doctorResult(
          'runtime.node-version',
          'runtime',
          'pass',
          `Node.js ${deps.nodeVersion} is supported.`,
        )
      : doctorResult(
          'runtime.node-version',
          'runtime',
          'failure',
          `Node.js ${deps.nodeVersion} is unsupported; Node.js 22 or newer is required.`,
        ),
  )

  try {
    const entry = deps.inspectExecutableEntry()
    results.push(
      entry.entryPath &&
        existsSync(entry.entryPath) &&
        existsSync(entry.currentBuildPath) &&
        entry.targetPath === entry.currentBuildPath
        ? doctorResult(
            'runtime.executable-entry',
            'runtime',
            'pass',
            'vcli executable entry targets the current build.',
          )
        : doctorResult(
            'runtime.executable-entry',
            'runtime',
            'failure',
            'vcli executable entry is missing or does not target the current build.',
          ),
    )
  } catch (error) {
    results.push(
      doctorResult(
        'runtime.executable-entry',
        'runtime',
        'failure',
        `Cannot inspect vcli executable entry: ${errorMessage(error, undefined)}`,
      ),
    )
  }

  let paths: ConfigPaths | undefined
  let pathDiscoveryFailed = false
  let config: VcliConfig | undefined
  const context = { cwd: deps.cwd, env: deps.env }
  if (deps.resolveDoctorConfig) {
    try {
      const resolved = deps.resolveDoctorConfig(context)
      paths = resolved.paths
      config = resolved.config.value
      results.push(
        doctorResult(
          'configuration.config',
          'configuration',
          'pass',
          'Unified configuration is valid.',
        ),
      )
    } catch (error) {
      pathDiscoveryFailed = true
      paths = fallbackConfigPaths(deps.env)
      results.push(
        doctorResult(
          'configuration.paths',
          'configuration',
          'failure',
          `Cannot resolve doctor configuration: ${errorMessage(error, undefined)}`,
        ),
      )
    }
  } else {
    try {
      paths = getConfigPaths(context)
    } catch (error) {
      pathDiscoveryFailed = true
      paths = fallbackConfigPaths(deps.env)
      results.push(
        doctorResult(
          'configuration.paths',
          'configuration',
          'failure',
          `Cannot discover configuration paths: ${errorMessage(error, undefined)}`,
        ),
      )
    }
    if (!pathDiscoveryFailed) {
      try {
        config = loadConfig(context).value
        results.push(
          doctorResult(
            'configuration.config',
            'configuration',
            'pass',
            'Unified configuration is valid.',
          ),
        )
      } catch (error) {
        results.push(
          doctorResult(
            'configuration.config',
            'configuration',
            'failure',
            `Unified configuration is invalid: ${errorMessage(error, undefined)}`,
          ),
        )
      }
    }
  }

  if (paths) {
    const configDirectory = path.dirname(paths.global)
    try {
      const exists = configDirectoryExists(configDirectory)
      results.push(
        !exists || hasPrivateMode(configDirectory, 0o700)
          ? doctorResult(
              'configuration.global-config-directory-mode',
              'configuration',
              'pass',
              'Global configuration directory permissions are secure.',
            )
          : doctorResult(
              'configuration.global-config-directory-mode',
              'configuration',
              'failure',
              'Global configuration directory must use mode 0700.',
              true,
            ),
      )
    } catch (error) {
      results.push(
        doctorResult(
          'configuration.global-config-directory-mode',
          'configuration',
          'failure',
          `Cannot inspect configuration directory: ${errorMessage(error, undefined)}`,
        ),
      )
    }

    try {
      const exists = configFileExists(paths.global)
      results.push(
        !exists || hasPrivateMode(paths.global, 0o600)
          ? doctorResult(
              'configuration.global-config-file-mode',
              'configuration',
              'pass',
              'Global configuration file permissions are secure.',
            )
          : doctorResult(
              'configuration.global-config-file-mode',
              'configuration',
              'failure',
              'Global configuration file must use mode 0600.',
              true,
            ),
      )
    } catch (error) {
      results.push(
        doctorResult(
          'configuration.global-config-file-mode',
          'configuration',
          'failure',
          `Cannot inspect configuration file: ${errorMessage(error, undefined)}`,
        ),
      )
    }

    try {
      const stale = staleTempFiles(configDirectory)
      results.push(
        stale.length === 0
          ? doctorResult(
              'configuration.vcli-temp-files',
              'configuration',
              'pass',
              'No stale vcli configuration temporary files were found.',
            )
          : doctorResult(
              'configuration.vcli-temp-files',
              'configuration',
              'warning',
              'Stale vcli configuration temporary files were found.',
              true,
            ),
      )
    } catch (error) {
      results.push(
        doctorResult(
          'configuration.vcli-temp-files',
          'configuration',
          'failure',
          `Cannot inspect configuration temporary files: ${errorMessage(error, undefined)}`,
        ),
      )
    }

    if (paths.project) {
      try {
        results.push(
          hasSensitiveProjectKey(paths.project)
            ? doctorResult(
                'configuration.project-sensitive-key',
                'configuration',
                'failure',
                'Project configuration contains a forbidden sensitive API key.',
              )
            : doctorResult(
                'configuration.project-sensitive-key',
                'configuration',
                'pass',
                'Project configuration contains no sensitive API key.',
              ),
        )
      } catch (error) {
        results.push(
          doctorResult(
            'configuration.project-sensitive-key',
            'configuration',
            'failure',
            `Cannot inspect project configuration: ${errorMessage(error, undefined)}`,
          ),
        )
      }
    }
  }

  try {
    results.push(
      deps.commandExists('git')
        ? doctorResult('development.git', 'development', 'pass', 'Git is available.')
        : doctorResult('development.git', 'development', 'failure', 'Git is not available.'),
    )
  } catch (error) {
    results.push(
      doctorResult(
        'development.git',
        'development',
        'failure',
        `Cannot determine Git availability: ${errorMessage(error, undefined)}`,
      ),
    )
  }

  try {
    const origin = deps.getOriginUrl(deps.cwd)
    results.push(
      origin
        ? doctorResult(
            'development.git-remote',
            'development',
            'pass',
            'Git origin remote is configured.',
          )
        : doctorResult(
            'development.git-remote',
            'development',
            'warning',
            'Git origin remote is not configured.',
          ),
    )
  } catch (error) {
    results.push(
      doctorResult(
        'development.git-remote',
        'development',
        'warning',
        `Cannot inspect Git origin remote: ${errorMessage(error, undefined)}`,
      ),
    )
  }

  let packageManagerAvailable = false
  for (const manager of PACKAGE_MANAGERS) {
    try {
      const available = deps.commandExists(manager)
      packageManagerAvailable ||= available
      results.push(
        doctorResult(
          `development.package-manager.${manager}`,
          'development',
          available ? 'pass' : 'pass',
          available ? `${manager} is available.` : `${manager} is not installed (optional).`,
        ),
      )
    } catch (error) {
      results.push(
        doctorResult(
          `development.package-manager.${manager}`,
          'development',
          'warning',
          `Cannot inspect ${manager}: ${errorMessage(error, undefined)}`,
        ),
      )
    }
  }
  results.push(
    packageManagerAvailable
      ? doctorResult(
          'development.package-managers',
          'development',
          'pass',
          'At least one supported package manager is available.',
        )
      : doctorResult(
          'development.package-managers',
          'development',
          'warning',
          'No supported package manager is available.',
        ),
  )

  const shell = shellFromEnvironment(deps.env)
  results.push(
    shell
      ? doctorResult('shell.current', 'shell', 'pass', `Supported shell detected: ${shell}.`)
      : doctorResult('shell.current', 'shell', 'warning', 'No supported shell was detected.'),
  )
  if (shell) {
    try {
      results.push(await deps.completionStatus(shell))
    } catch (error) {
      results.push(
        doctorResult(
          'shell.completion',
          'shell',
          'warning',
          `Cannot inspect shell completion: ${errorMessage(error, undefined)}`,
          true,
        ),
      )
    }
  }

  const settings = config ? resolvedAi(config) : {}
  if (!settings.apiKey) {
    results.push(doctorResult('ai.api-key', 'ai', 'warning', 'No AI API key is configured.'))
  } else {
    results.push(doctorResult('ai.api-key', 'ai', 'pass', 'AI API key is configured.'))
    results.push(
      await checkModels(deps, settings as { apiKey: string; model?: string; baseURL?: string }),
    )
  }

  return redactResultMessages(results, [deps.env.DEEPSEEK_API_KEY, config?.ai?.apiKey])
}

export function doctorExitCode(results: DoctorResult[]): 0 | 1 {
  return results.some((result) => result.severity === 'failure') ? 1 : 0
}

export interface CompletionInspection {
  shell: string
  installed: boolean
  upToDate: boolean
}

/**
 * 将补全服务的安装/时效状态映射为结构化诊断结果。
 * 缺失或过期都记为可修复的警告，doctor --fix 通过 repairCompletion 重新安装。
 */
export function completionStatusResult(inspection: CompletionInspection): DoctorResult {
  if (!inspection.installed) {
    return doctorResult(
      'shell.completion',
      'shell',
      'warning',
      `${inspection.shell} 补全尚未安装。`,
      true,
    )
  }
  if (!inspection.upToDate) {
    return doctorResult(
      'shell.completion',
      'shell',
      'warning',
      `${inspection.shell} 补全已过期，需要重新生成。`,
      true,
    )
  }
  return doctorResult(
    'shell.completion',
    'shell',
    'pass',
    `${inspection.shell} 补全已安装且为最新。`,
  )
}

function defaultFixConfigDirectoryMode(directory: string): void {
  chmodSync(directory, 0o700)
}

function defaultFixConfigFileMode(file: string): void {
  chmodSync(file, 0o600)
}

function defaultCleanupVcliTempFiles(directory: string): void {
  for (const entry of staleTempFiles(directory)) {
    const file = path.join(directory, entry)
    if (statSync(file).isFile()) unlinkSync(file)
  }
}

export async function fixDoctorIssues(
  results: DoctorResult[],
  deps: DoctorDependenciesWithFixes,
): Promise<DoctorResult[]> {
  const requested = results.filter((result) => result.fixable)
  for (const result of requested) {
    if (!FIXABLE_IDS.has(result.id)) throw new Error(`Unknown doctor fix ID: ${result.id}`)
  }

  const context = { cwd: deps.cwd, env: deps.env }
  const paths = deps.resolveDoctorConfig
    ? deps.resolveDoctorConfig(context).paths
    : getConfigPaths(context)
  const directory = path.dirname(paths.global)
  const shell = shellFromEnvironment(deps.env)
  for (const result of requested) {
    switch (result.id) {
      case 'configuration.global-config-directory-mode':
        await (deps.fixConfigDirectoryMode ?? defaultFixConfigDirectoryMode)(directory)
        break
      case 'configuration.global-config-file-mode':
        await (deps.fixConfigFileMode ?? defaultFixConfigFileMode)(paths.global)
        break
      case 'configuration.vcli-temp-files':
        await (deps.cleanupVcliTempFiles ?? defaultCleanupVcliTempFiles)(directory)
        break
      case 'shell.completion':
        if (!shell || !deps.repairCompletion)
          throw new Error('Shell completion repair is unavailable.')
        await deps.repairCompletion(shell)
        break
    }
  }
  return runDoctor(deps)
}
