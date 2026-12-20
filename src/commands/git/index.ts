import type { Command } from 'commander'
import { execSync } from 'child_process'
import * as fs from 'fs'
import * as path from 'path'
import chalk from 'chalk'
import type { CommandModule } from '../../types/index.js'
import { validateCommitMessage } from '../../utils/git.js'
function commandError(error: unknown): string {
  if (error && typeof error === 'object' && 'stdout' in error) {
    const stdout = error.stdout
    if (typeof stdout === 'string' && stdout) return stdout
    if (Buffer.isBuffer(stdout) && stdout.length) return stdout.toString()
  }
  return error instanceof Error ? error.message : String(error)
}

const configMaps = {
  person: {
    name: 'skyiimaple',
    email: 'skyiimaple@gmail.com',
  },
  work: {
    name: 'suzifeng',
    email: 'suzifeng@kungeek.com',
  },
}
const gitCommand: CommandModule = {
  register: (program: Command) => {
    const git = program.command('git').description('Git 相关辅助命令')

    git
      .command('status')
      .description('显示精简的 git 状态')
      .action(() => {
        try {
          const status = execSync('git status --short').toString()
          if (!status) {
            console.log(chalk.green('工作区很干净。'))
          } else {
            console.log(chalk.cyan('当前状态:'))
            console.log(status)
          }
        } catch {
          console.error(chalk.red('错误: 不是 git 仓库或未安装 git。'))
        }
      })

    git
      .command('qcommit')
      .description('规范化快速提交所有更改')
      .argument('<message>', '提交信息 (遵循 Angular 规范)')
      .action((message: string) => {
        // 校验规范
        const { valid, error } = validateCommitMessage(message)
        if (!valid) {
          console.error(error)
          process.exit(1)
        }

        try {
          console.log(chalk.yellow('正在添加所有更改...'))
          execSync('git add .')
          console.log(chalk.yellow(`正在提交，信息为: "${message}"...`))
          const result = execSync(`git commit -m "${message}"`).toString()
          console.log(chalk.green('提交成功！'))
          console.log(result)
        } catch (error: unknown) {
          console.error(chalk.red('提交失败:'), commandError(error))
        }
      })

    git
      .command('commit-lint')
      .description('检查提交信息是否符合规范')
      .argument('<message>', '待检查的提交信息')
      .action((message: string) => {
        const { valid, error } = validateCommitMessage(message)
        if (valid) {
          console.log(chalk.green('√ 提交信息符合规范'))
        } else {
          console.error(error)
          process.exit(1)
        }
      })

    git
      .command('push')
      .description('推送当前分支到远程仓库')
      .action(() => {
        try {
          console.log(chalk.yellow('正在推送代码...'))
          const result = execSync('git push').toString()
          console.log(chalk.green('推送成功！'))
          console.log(result)
        } catch (error: unknown) {
          console.error(chalk.red('推送失败:'), commandError(error))
        }
      })

    git
      .command('merge-to')
      .description('将当前分支合并到指定分支')
      .argument('<target>', '目标分支名称')
      .action((target: string) => {
        let currentBranch = ''
        try {
          // 获取当前分支名
          currentBranch = execSync('git rev-parse --abbrev-ref HEAD').toString().trim()

          console.log(chalk.yellow(`正在从 ${currentBranch} 合并到 ${target}...`))

          // 切换到目标分支
          console.log(chalk.blue(`正在切换到分支: ${target}`))
          execSync(`git checkout ${target}`)

          // 执行合并
          console.log(chalk.blue(`正在合并 ${currentBranch}...`))
          const mergeResult = execSync(`git merge ${currentBranch}`).toString()
          console.log(chalk.green('合并成功！'))
          console.log(mergeResult)

          // 合并成功后，将目标分支推送到远程 origin
          // 使用 --set-upstream，兼顾目标分支在远程尚未存在（自动创建并建立跟踪）的情况
          console.log(chalk.blue(`正在推送 ${target} 到远程 origin...`))
          try {
            const pushResult = execSync(`git push --set-upstream origin ${target}`).toString()
            console.log(chalk.green('推送成功！'))
            console.log(pushResult)
          } catch (pushError: unknown) {
            console.error(chalk.red('推送失败:'), commandError(pushError))
            console.error(
              chalk.yellow(
                `发生了什么: ${target} 分支已在本地完成合并，但推送到远程 origin 失败。`,
              ),
            )
            console.error(
              chalk.yellow(
                '检查哪里: 网络连接、是否存在名为 origin 的远程、是否有推送权限、远程是否有需要先拉取的新提交。',
              ),
            )
            console.error(
              chalk.yellow(
                `下一步: 修复后可手动执行 "git checkout ${target} && git push origin ${target}"。`,
              ),
            )
            // 不吞掉退出码
            process.exitCode = 1
          }

          // 切换回原分支
          console.log(chalk.blue(`正在切换回分支: ${currentBranch}`))
          execSync(`git checkout ${currentBranch}`)
        } catch (error: unknown) {
          console.error(chalk.red('合并失败:'), commandError(error))
          console.error(
            chalk.yellow(
              '发生了什么: 切换到目标分支或合并过程中出错（可能存在合并冲突），已跳过推送。',
            ),
          )
          console.error(
            chalk.yellow('检查哪里: 使用 "git status" 查看是否有冲突文件或未提交的改动。'),
          )
          console.error(
            chalk.yellow(
              '下一步: 解决冲突后手动完成合并与推送，或执行 "git merge --abort" 放弃本次合并。',
            ),
          )
          process.exitCode = 1
          // 如果切换分支后失败，尝试切回来
          if (currentBranch) {
            try {
              execSync(`git checkout ${currentBranch}`)
            } catch {
              /* Preserve the original merge failure when returning to the branch fails. */
            }
          }
        }
      })

    git
      .command('config')
      .argument('<type>', '项目类型 (person/work)')
      .description('设置当前仓库git配置为个人项目提交的 name和email')
      .action((type: string) => {
        const config = configMaps[type as keyof typeof configMaps]
        if (!config) {
          console.error(chalk.red('无效的项目类型。请使用 person 或 work。'))
          process.exit(1)
        }
        setConfigByType('local', config.name, config.email)
      })

    git
      .command('set-all-config')
      .argument('<type>', '项目类型 (person/work)')
      .description('设置当前目录下所有 Git 仓库的 user.name 和 user.email')
      .action(async (type: string) => {
        const config = configMaps[type as keyof typeof configMaps]
        if (!config) {
          console.error(chalk.red('无效的项目类型。请使用 person 或 work。'))
          process.exit(1)
        }
        await setAllGitConfigs(config.name, config.email)
      })

    git
      .command('set-remote-ssh')
      .description('将当前 Git 仓库的远程 origin URL 更改为 SSH 格式')
      .action(() => {
        try {
          // 获取当前 origin 的 URL
          const currentUrl = execSync('git remote get-url origin').toString().trim()
          console.log(chalk.yellow(`当前远程 origin URL: ${currentUrl}`))

          // 尝试从 URL 中解析出用户名和仓库名
          let username = ''
          let repoName = ''

          // 匹配 HTTPS 格式: https://github.com/username/repo.git
          const httpsMatch = currentUrl.match(/https:\/\/github\.com\/(.+?)\/(.+?)(?:\.git)?$/)
          if (httpsMatch) {
            username = httpsMatch[1]
            repoName = httpsMatch[2]
          } else {
            // 匹配 SSH 格式: git@github.com:username/repo.git (如果已经是 SSH 格式，则无需更改)
            const sshMatch = currentUrl.match(/git@github\.com:(.+?)\/(.+?)(?:\.git)?$/)
            if (sshMatch) {
              console.log(chalk.green('远程 origin URL 已经是 SSH 格式，无需更改。'))
              return
            }
          }

          if (!username || !repoName) {
            console.error(chalk.red('无法从当前 URL 解析出用户名和仓库名。请确保 URL 格式正确。'))
            process.exit(1)
          }

          const newSshUrl = `git@github.com:${username}/${repoName}.git`
          execSync(`git remote set-url origin ${newSshUrl}`)
          console.log(chalk.green(`远程 origin URL 已成功更改为 SSH 格式: ${newSshUrl}`))
        } catch (error: unknown) {
          console.error(chalk.red('更改远程 URL 失败:'), commandError(error))
          console.error(chalk.red('请确保您在 Git 仓库中，并且存在名为 "origin" 的远程仓库。'))
        }
      })
  },
}

const setConfigByType = (type: 'local' | 'global', name: string, email: string) => {
  try {
    console.log(chalk.yellow(`正在设置${type}配置项:`))
    execSync(`git config --${type} user.name "${name}"`)
    execSync(`git config --${type} user.email "${email}"`)
    console.log(chalk.green('配置项设置成功！'))
    // 打印当前配置
    console.log(chalk.yellow(`当前${type}配置:`))
    const config = execSync(`git config --${type} --list`).toString()
    console.log(config)
  } catch (error: unknown) {
    console.error(chalk.red(`配置项设置失败(${type}):`), commandError(error))
  }
}

const setAllGitConfigs = async (name: string, email: string) => {
  console.log(
    chalk.yellow(
      `正在当前目录及其子目录中查找 Git 仓库并设置 user.name 为 "${name}"，user.email 为 "${email}"...`,
    ),
  )

  const findGitRepos = (dir: string): string[] => {
    let gitRepos: string[] = []
    const gitDir = path.join(dir, '.git')

    // 如果当前目录就是 Git 仓库的根目录，则直接返回
    if (fs.existsSync(gitDir) && fs.statSync(gitDir).isDirectory()) {
      return [dir]
    }

    const files = fs.readdirSync(dir)

    for (const file of files) {
      const fullPath = path.join(dir, file)
      const stats = fs.statSync(fullPath)

      if (stats.isDirectory()) {
        // 排除 node_modules 目录
        if (file === 'node_modules') {
          continue
        }
        gitRepos = gitRepos.concat(findGitRepos(fullPath))
      }
    }
    return gitRepos
  }

  const currentDir = process.cwd()
  const gitRepos = findGitRepos(currentDir)

  if (gitRepos.length === 0) {
    console.log(chalk.yellow('未找到任何 Git 仓库。'))
    return
  }

  for (const repoPath of gitRepos) {
    try {
      console.log(chalk.cyan(`\n正在配置仓库: ${repoPath}`))

      // 读取当前配置
      let currentName = ''
      let currentEmail = ''
      try {
        currentName = execSync('git config user.name', { cwd: repoPath, stdio: 'pipe' })
          .toString()
          .trim()
        currentEmail = execSync('git config user.email', { cwd: repoPath, stdio: 'pipe' })
          .toString()
          .trim()
      } catch {
        // 如果读取失败，说明可能没有配置，按需设置
      }

      let nameChanged = false
      let emailChanged = false

      if (currentName !== name) {
        execSync(`git config user.name "${name}"`, { cwd: repoPath })
        nameChanged = true
      }
      if (currentEmail !== email) {
        execSync(`git config user.email "${email}"`, { cwd: repoPath })
        emailChanged = true
      }

      if (nameChanged || emailChanged) {
        console.log(chalk.green('配置成功！'))
      } else {
        console.log(chalk.green('配置已是最新，无需更改。'))
      }
    } catch (error: unknown) {
      console.error(chalk.red(`配置仓库 ${repoPath} 失败:`), commandError(error))
    }
  }
  console.log(chalk.green('\n所有指定 Git 仓库配置完成！'))
}

export default gitCommand
