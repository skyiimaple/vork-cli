import type { Command } from 'commander'
import inquirer from 'inquirer'
import { spawn } from 'child_process'
import chalk from 'chalk'
import type { CommandModule } from '../../types/index.js'
import { PROJECT_TEMPLATES } from './constants.js'

const createCommand: CommandModule = {
  register: (program: Command) => {
    program
      .command('create [project-name]')
      .alias('c')
      .description('创建一个前端项目，目前支持 Vue, React, Vite')
      .action(async (projectName: string) => {
        try {
          const result = await inquirer.prompt([
            {
              type: 'input',
              name: 'name',
              message: '请输入项目名称:',
              default: projectName || 'my-app',
              when: !projectName,
            },
            {
              type: 'list',
              name: 'templateValue',
              message: '请选择项目模板:',
              choices: PROJECT_TEMPLATES.map((t) => ({ name: t.name, value: t.value })),
            },
          ])

          const name = projectName || result.name
          const templateValue = result.templateValue

          // 查找匹配的配置
          const config = PROJECT_TEMPLATES.find((t) => t.value === templateValue)

          if (!config) {
            throw new Error(`未找到模板配置: ${templateValue}`)
          }

          console.log(
            chalk.cyan(
              `\n正在准备创建项目: ${chalk.bold(name)}，使用模板: ${chalk.bold(config.name)}...\n`,
            ),
          )

          const child = spawn(config.command, config.args(name), {
            stdio: 'inherit',
            shell: true,
          })

          child.on('close', (code) => {
            if (code === 0) {
              console.log(chalk.green(`\n√ 项目 ${chalk.bold(name)} 创建成功！\n`))
            } else {
              console.error(chalk.red(`\n× 项目 ${chalk.bold(name)} 创建失败，退出码: ${code}\n`))
            }
          })
        } catch (error: unknown) {
          console.error(
            chalk.red('\n发生错误:'),
            error instanceof Error ? error.message : String(error),
          )
        }
      })
  },
}

export default createCommand
