import { existsSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import type { VcliConfig } from './schema.js'

export interface ConfigContext {
  cwd?: string
  env?: Record<string, string | undefined>
  cli?: Partial<VcliConfig>
}

export interface ConfigPaths {
  global: string
  project?: string
  gitRoot?: string
}

export function findGitRoot(cwd = process.cwd()): string | undefined {
  let current = path.resolve(cwd)

  while (true) {
    const marker = path.join(current, '.git')
    if (existsSync(marker)) {
      const status = statSync(marker)
      if (status.isDirectory() || status.isFile()) return current
    }

    const parent = path.dirname(current)
    if (parent === current) return undefined
    current = parent
  }
}

export function getConfigPaths(context: ConfigContext = {}): ConfigPaths {
  const cwd = path.resolve(context.cwd ?? process.cwd())
  const env = context.env ?? process.env
  const configHome = path.resolve(env.XDG_CONFIG_HOME || path.join(homedir(), '.config'))
  const gitRoot = findGitRoot(cwd)

  return {
    global: path.join(configHome, 'vcli', 'config.json'),
    ...(gitRoot ? { project: path.join(gitRoot, '.vclirc.json'), gitRoot } : {}),
  }
}
