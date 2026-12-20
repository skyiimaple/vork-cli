import {
  chmodSync,
  closeSync,
  copyFileSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { validateConfig, type VcliConfig } from '../config/schema.js'

/**
 * 旧版扁平 AI 配置结构：{ apiKey, model }（历史上位于 ~/.config/scli/config.json，
 * 更名后遗留在 ~/.config/vcli/config.json）。迁移只识别这几个字段。
 */
interface LegacyFlatConfig {
  apiKey?: unknown
  model?: unknown
  baseURL?: unknown
}

export type MigrationResult =
  | { status: 'migrated'; newPath: string; backupPath?: string }
  | { status: 'already'; newPath: string }
  | { status: 'not-found' }
  | { status: 'failed'; message: string; oldPath: string }

export interface MigrateOptions {
  oldPath: string
  newPath: string
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readJsonFile(file: string): { found: true; value: unknown } | { found: false } {
  let source: string
  try {
    source = readFileSync(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { found: false }
    throw error
  }
  return { found: true, value: JSON.parse(source) }
}

/** 将扁平旧配置转换为统一配置的 ai 字段，只保留合法的已知值。 */
function aiFromLegacy(flat: LegacyFlatConfig): NonNullable<VcliConfig['ai']> {
  const ai: NonNullable<VcliConfig['ai']> = {}
  if (typeof flat.apiKey === 'string' && flat.apiKey.trim()) ai.apiKey = flat.apiKey
  if (typeof flat.model === 'string' && flat.model.trim()) ai.model = flat.model
  if (typeof flat.baseURL === 'string' && flat.baseURL.trim()) ai.baseURL = flat.baseURL
  return ai
}

/** 合并：目标（新格式）已有值优先，旧值只补充缺失字段。 */
function mergeAi(
  legacy: NonNullable<VcliConfig['ai']>,
  existing: NonNullable<VcliConfig['ai']> | undefined,
): NonNullable<VcliConfig['ai']> {
  return {
    ...legacy,
    ...Object.fromEntries(
      Object.entries(existing ?? {}).filter(([, value]) => value !== undefined),
    ),
  }
}

function writeVerifiedConfig(target: string, expected: VcliConfig): string {
  const directory = path.dirname(target)
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  chmodSync(directory, 0o700)

  const temporary = path.join(directory, `.vcli-tmp-${process.pid}-${randomUUID()}`)
  const contents = `${JSON.stringify(expected, null, 2)}\n`
  const descriptor = openSync(temporary, 'wx', 0o600)
  try {
    writeFileSync(descriptor, contents, 'utf8')
    fsyncSync(descriptor)
  } finally {
    closeSync(descriptor)
  }
  chmodSync(temporary, 0o600)

  try {
    // 在替换前校验临时文件：解析、校验、深度比对、权限，确保只有验证通过才落盘。
    const reloaded = validateConfig(JSON.parse(readFileSync(temporary, 'utf8')), 'global')
    if (!isDeepStrictEqual(reloaded, expected)) {
      throw new Error('迁移后配置与预期不一致')
    }
    if ((statSync(temporary).mode & 0o777) !== 0o600) {
      throw new Error('迁移后配置文件权限不是 0600')
    }
    renameSync(temporary, target)
  } catch (error) {
    try {
      unlinkSync(temporary)
    } catch {
      // 保留原始错误。
    }
    throw error
  }

  chmodSync(target, 0o600)
  chmodSync(directory, 0o700)
  return target
}

/**
 * 一次性迁移：将旧扁平 AI 配置转换为版本化统一配置。
 * - 旧文件缺失：not-found，不创建新文件。
 * - 旧文件已是版本化格式（就地场景）：already。
 * - 解析、校验、写入或校验失败：failed，且不覆盖或删除原文件。
 * - 成功：migrated。就地升级会先备份原文件；跨路径迁移在成功后清理旧文件及空目录。
 */
export function migrateScliConfig(options: MigrateOptions): MigrationResult {
  const oldPath = path.resolve(options.oldPath)
  const newPath = path.resolve(options.newPath)
  const inPlace = oldPath === newPath

  let oldRead
  try {
    oldRead = readJsonFile(oldPath)
  } catch (error) {
    return {
      status: 'failed',
      message: `无法解析旧配置 ${oldPath}: ${(error as Error).message}`,
      oldPath,
    }
  }
  if (!oldRead.found) return { status: 'not-found' }
  if (!isPlainObject(oldRead.value)) {
    return { status: 'failed', message: `旧配置 ${oldPath} 不是合法对象`, oldPath }
  }

  // 旧文件已是新格式（含 version/ai）：视为已迁移，避免二次转换或覆盖。
  const alreadyVersioned = 'version' in oldRead.value || 'ai' in oldRead.value
  if (alreadyVersioned) {
    try {
      validateConfig(oldRead.value, 'global')
    } catch (error) {
      return {
        status: 'failed',
        message: `旧配置 ${oldPath} 无法校验：${(error as Error).message}`,
        oldPath,
      }
    }
    if (inPlace) return { status: 'already', newPath }
  }

  const legacyAi = aiFromLegacy(oldRead.value as LegacyFlatConfig)

  // 目标已有新格式配置（仅跨路径场景）：新值优先，旧值补缺。
  let existingAi: NonNullable<VcliConfig['ai']> | undefined
  const existingTop: Pick<VcliConfig, 'editor' | 'packageManager'> = {}
  let targetExists = false
  if (!inPlace) {
    let newRead
    try {
      newRead = readJsonFile(newPath)
    } catch (error) {
      return {
        status: 'failed',
        message: `无法解析目标配置 ${newPath}: ${(error as Error).message}`,
        oldPath,
      }
    }
    if (newRead.found) {
      targetExists = true
      try {
        const existing = validateConfig(newRead.value, 'global')
        existingAi = existing.ai
        if (existing.editor) existingTop.editor = existing.editor
        if (existing.packageManager) existingTop.packageManager = existing.packageManager
      } catch (error) {
        return {
          status: 'failed',
          message: `目标配置 ${newPath} 无法校验：${(error as Error).message}`,
          oldPath,
        }
      }
    }
  }

  const mergedAi = mergeAi(legacyAi, existingAi)
  const candidate: VcliConfig = { version: 1, ...existingTop }
  if (Object.keys(mergedAi).length > 0) candidate.ai = mergedAi

  let finalConfig: VcliConfig
  try {
    finalConfig = validateConfig(candidate, 'global')
  } catch (error) {
    return { status: 'failed', message: `迁移结果无法校验：${(error as Error).message}`, oldPath }
  }

  // 先备份将被替换的目标文件（就地场景即旧文件本身）。
  let backupPath: string | undefined
  const backupSource = inPlace ? oldPath : targetExists ? newPath : undefined
  if (backupSource) {
    backupPath = `${backupSource}.bak-${Date.now()}`
    try {
      copyFileSync(backupSource, backupPath)
      chmodSync(backupPath, 0o600)
    } catch (error) {
      return {
        status: 'failed',
        message: `备份失败 ${backupSource}: ${(error as Error).message}`,
        oldPath,
      }
    }
  }

  try {
    writeVerifiedConfig(newPath, finalConfig)
  } catch (error) {
    return { status: 'failed', message: `写入新配置失败：${(error as Error).message}`, oldPath }
  }

  // 跨路径成功后清理旧文件及空的旧目录；就地场景不删除。
  if (!inPlace) {
    try {
      unlinkSync(oldPath)
      const oldDir = path.dirname(oldPath)
      if (readdirSync(oldDir).length === 0) rmdirSync(oldDir)
    } catch {
      // 旧文件清理失败不影响已成功的迁移结果。
    }
  }

  return { status: 'migrated', newPath, ...(backupPath ? { backupPath } : {}) }
}

function globalConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  const configHome = path.resolve(env.XDG_CONFIG_HOME || path.join(homedir(), '.config'))
  return path.join(configHome, 'vcli', 'config.json')
}

function legacyScliPath(env: NodeJS.ProcessEnv = process.env): string {
  const configHome = path.resolve(env.XDG_CONFIG_HOME || path.join(homedir(), '.config'))
  return path.join(configHome, 'scli', 'config.json')
}

/** CLI 入口：解析默认路径并执行迁移；只打印路径与状态，绝不打印任何配置值。 */
export function runMigrationCli(env: NodeJS.ProcessEnv = process.env): number {
  const newPath = globalConfigPath(env)
  const legacy = legacyScliPath(env)
  let oldExists = true
  try {
    statSync(legacy)
  } catch {
    oldExists = false
  }
  const oldPath = oldExists ? legacy : newPath

  const result = migrateScliConfig({ oldPath, newPath })
  switch (result.status) {
    case 'migrated':
      console.log(`已迁移到统一配置：${result.newPath}`)
      if (result.backupPath) console.log(`原配置已备份：${result.backupPath}`)
      return 0
    case 'already':
      console.log(`配置已是统一格式，无需迁移：${result.newPath}`)
      return 0
    case 'not-found':
      console.log(`未找到需要迁移的旧配置（${oldPath}），跳过。`)
      return 0
    case 'failed':
      console.error(`迁移失败：${result.message}`)
      console.error(`原文件保持不变：${result.oldPath}`)
      return 1
  }
}

const invokedDirectly =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invokedDirectly) {
  process.exitCode = runMigrationCli()
}
