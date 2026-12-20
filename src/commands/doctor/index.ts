import { execFileSync } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import chalk from 'chalk'
import type { Command } from 'commander'
import { loadConfig } from '../../config/store.js'
import { getConfigPaths } from '../../config/paths.js'
import {
  completionStatus as inspectCompletion,
  generateCompletion,
  installCompletion,
  type SupportedShell,
} from '../../services/completion.js'
import {
  completionStatusResult,
  doctorExitCode,
  fixDoctorIssues,
  runDoctor,
  type DoctorDependencies,
  type DoctorFixDependencies,
  type DoctorResult,
} from '../../services/doctor.js'
import type { CommandModule } from '../../types/index.js'

type CreateDoctorDependencies = () => DoctorDependencies

const CATEGORY_TITLES: Record<DoctorResult['category'], string> = {
  runtime: 'Runtime',
  configuration: 'Configuration',
  development: 'Development',
  ai: 'AI',
  shell: 'Shell',
}

const CATEGORIES = Object.keys(CATEGORY_TITLES) as DoctorResult['category'][]

function commandExists(name: string): boolean {
  try {
    execFileSync(process.platform === 'win32' ? 'where' : 'which', [name], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

function getOriginUrl(cwd: string): string | undefined {
  try {
    const origin = execFileSync('git', ['config', '--get', 'remote.origin.url'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
    return origin || undefined
  } catch {
    return undefined
  }
}

function inspectExecutableEntry(): ReturnType<DoctorDependencies['inspectExecutableEntry']> {
  const entryPath = process.argv[1] ? path.resolve(process.argv[1]) : undefined
  const currentBuildPath = realpathSync(fileURLToPath(new URL('../../index.js', import.meta.url)))
  return {
    entryPath,
    targetPath: entryPath ? realpathSync(entryPath) : undefined,
    currentBuildPath,
  }
}

export function createDoctorDependencies(
  program: Command,
): DoctorDependencies & DoctorFixDependencies {
  const env = { ...process.env }
  const cwd = process.cwd()
  return {
    nodeVersion: process.version,
    inspectExecutableEntry,
    cwd,
    env,
    commandExists,
    getOriginUrl,
    fetch: globalThis.fetch,
    completionStatus: async (shell) => {
      const target = shell as SupportedShell
      const status = inspectCompletion({ shell: target })
      let upToDate = false
      if (status.installed) {
        try {
          upToDate = readFileSync(status.scriptPath, 'utf8') === generateCompletion(program, target)
        } catch {
          upToDate = false
        }
      }
      return completionStatusResult({ shell: target, installed: status.installed, upToDate })
    },
    repairCompletion: async (shell) => {
      installCompletion({ program, shell: shell as SupportedShell })
    },
    resolveDoctorConfig: (context) => ({
      paths: getConfigPaths(context),
      config: loadConfig(context),
    }),
  }
}

function symbolFor(result: DoctorResult): string {
  if (result.severity === 'pass') return chalk.green('✓')
  if (result.severity === 'warning') return chalk.yellow('!')
  return chalk.red('✗')
}

function renderResults(results: DoctorResult[]): void {
  for (const category of CATEGORIES) {
    console.log(CATEGORY_TITLES[category])
    for (const result of results.filter((item) => item.category === category)) {
      console.log(`  ${symbolFor(result)} ${result.message}`)
    }
  }
}

export function registerDoctorCommand(
  program: Command,
  createDependencies: CreateDoctorDependencies = () => createDoctorDependencies(program),
): void {
  program
    .command('doctor')
    .description('检查 vcli 运行环境和配置')
    .option('--fix', '修复 vcli 可安全修复的问题')
    .action(async ({ fix }: { fix?: boolean }) => {
      const dependencies = createDependencies()
      const initial = await runDoctor(dependencies)
      renderResults(initial)

      let final = initial
      if (fix) {
        const fixable = initial.filter((result) => result.fixable)
        for (const result of fixable) console.log(`Attempting fix: ${result.id}`)
        if (fixable.length > 0) {
          final = await fixDoctorIssues(initial, dependencies)
          console.log('Rechecking after fixes')
          renderResults(final)
        }
      }
      process.exitCode = doctorExitCode(final)
    })
}

const doctorCommand: CommandModule = { register: registerDoctorCommand }

export default doctorCommand
