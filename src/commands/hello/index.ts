import type { Command } from 'commander'
import type { CommandModule } from '../../types/index.js'

const helloCommand: CommandModule = {
  register: (program: Command) => {
    program
      .command('hello')
      .description('Say hello to someone')
      .argument('<name>', 'name of the person to greet')
      .option('-p, --prefix <prefix>', 'greeting prefix', 'Hello')
      .action((name: string, options: { prefix: string }) => {
        console.log(`${options.prefix}, ${name}!`)
      })
  },
}

export default helloCommand
