import { Command } from 'commander'
import * as fs from 'fs'
import * as path from 'path'
import { fileURLToPath, pathToFileURL } from 'url'
import type { CommandModule } from './types/index.js'
import packageJson from '../package.json' with { type: 'json' }

const currentDir = path.dirname(fileURLToPath(import.meta.url))

async function loadCommands(program: Command): Promise<void> {
  const commandsDir = path.join(currentDir, 'commands')

  if (!fs.existsSync(commandsDir)) return

  const folders = fs.readdirSync(commandsDir)

  for (const folder of folders) {
    const commandPath = path.join(commandsDir, folder)
    const stats = fs.statSync(commandPath)

    if (stats.isDirectory()) {
      try {
        const moduleUrl = pathToFileURL(path.join(commandPath, 'index.js')).href
        const commandModule = (await import(moduleUrl)).default as CommandModule

        if (commandModule && typeof commandModule.register === 'function') {
          commandModule.register(program)
        }
      } catch (error) {
        console.error(`无法从 ${folder} 加载命令:`, error)
      }
    }
  }
}

export async function createProgram(): Promise<Command> {
  const program = new Command()
    .name('vcli')
    .description(packageJson.description)
    .version(packageJson.version)
  await loadCommands(program)
  return program
}
