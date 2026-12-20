import chalk from 'chalk'

/**
 * 允许的提交类型及其描述
 */
export const COMMIT_TYPES = {
  feat: '新功能',
  fix: '修复 Bug',
  docs: '文档变更',
  style: '代码格式（不影响功能）',
  refactor: '重构（既不是修复也不是新功能）',
  perf: '性能优化',
  test: '添加或修改测试',
  build: '构建系统或外部依赖变更',
  ci: 'CI 配置或脚本变更',
  chore: '日常事务（非 src 或测试文件修改）',
  revert: '代码回退',
}

/**
 * 校验提交信息是否符合规范
 * 规范格式: <type>(<scope>): <subject>
 */
export const validateCommitMessage = (message: string): { valid: boolean; error?: string } => {
  const commitRE =
    /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\(.+\))?: .{1,50}/

  if (!commitRE.test(message)) {
    let errorMsg = chalk.red('\n  错误: 提交信息不符合规范。\n\n')
    errorMsg += chalk.yellow('  规范格式为: <类型>(范围): 描述\n')
    errorMsg += chalk.yellow('  例如: feat(ui): 增加登录按钮\n\n')
    errorMsg += chalk.cyan('  允许的类型包括:\n')

    Object.entries(COMMIT_TYPES).forEach(([type, desc]) => {
      errorMsg += `    ${chalk.bold(type.padEnd(10))} - ${desc}\n`
    })

    return { valid: false, error: errorMsg }
  }

  return { valid: true }
}
