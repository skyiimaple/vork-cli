import type { Command } from 'commander'
import type { CommandModule } from '../../types/index.js'
import {
  detectShell,
  generateCompletion,
  installCompletion,
  uninstallCompletion,
  type SupportedShell,
} from '../../services/completion.js'

const SUPPORTED_SHELLS: readonly SupportedShell[] = ['zsh', 'bash', 'fish']

interface ShellOption {
  shell?: string
}

function reportError(error: unknown): void {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}

/**
 * 解析目标 Shell：优先使用显式 --shell，其次根据环境自动识别。
 * 无法可靠识别时抛出可操作的中文错误，提示使用 --shell zsh|bash|fish。
 */
function resolveShell(explicit?: string): SupportedShell {
  if (explicit) {
    const normalized = explicit.trim()
    if ((SUPPORTED_SHELLS as readonly string[]).includes(normalized)) {
      return normalized as SupportedShell
    }
    throw new Error(`不支持的 Shell：${explicit}。请使用 --shell zsh|bash|fish`)
  }
  const detected = detectShell(process.env)
  if (detected) return detected
  throw new Error('无法识别当前 Shell，请显式指定 --shell zsh|bash|fish')
}

export function registerCompletionCommand(program: Command): void {
  const completion = program.command('completion').description('生成并管理 Shell 自动补全')

  for (const shell of SUPPORTED_SHELLS) {
    completion
      .command(shell)
      .description(`输出 ${shell} 补全脚本到标准输出`)
      .action(() => {
        // 脚本内容只写标准输出，便于用户重定向或调试。
        process.stdout.write(`${generateCompletion(program, shell)}\n`)
      })
  }

  completion
    .command('install')
    .description('为当前或指定 Shell 安装补全')
    .option('--shell <shell>', '目标 Shell：zsh、bash 或 fish')
    .action((options: ShellOption) => {
      try {
        const shell = resolveShell(options.shell)
        const result = installCompletion({ program, shell })
        // 安装状态写标准错误，避免污染可被重定向的脚本输出。
        console.error(
          result.changed
            ? `已为 ${shell} 安装补全：\n  脚本：${result.scriptPath}\n  启动项：${result.startupPath}\n请重新打开终端或重新加载配置后生效。`
            : `${shell} 补全已是最新：${result.scriptPath}`,
        )
      } catch (error) {
        reportError(error)
      }
    })

  completion
    .command('uninstall')
    .description('移除当前或指定 Shell 的 vcli 补全')
    .option('--shell <shell>', '目标 Shell：zsh、bash 或 fish')
    .action((options: ShellOption) => {
      try {
        const shell = resolveShell(options.shell)
        const result = uninstallCompletion({ shell })
        console.error(
          result.changed
            ? `已移除 ${shell} 的 vcli 补全。`
            : `${shell} 未安装 vcli 补全，无需移除。`,
        )
      } catch (error) {
        reportError(error)
      }
    })
}

const completionCommand: CommandModule = { register: registerCompletionCommand }

export default completionCommand
