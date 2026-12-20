import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import type { Command, Option } from 'commander'

export type SupportedShell = 'zsh' | 'bash' | 'fish'

export interface CompletionPathOptions {
  shell: SupportedShell
  home?: string
  configRoot?: string
}

export interface CompletionPaths {
  scriptPath: string
  startupPath: string
}

export interface CompletionStatus extends CompletionPaths {
  installed: boolean
}

export interface InstallCompletionOptions extends CompletionPathOptions {
  program: Command
}

const START_MARKER = '# >>> vcli completion >>>'
const END_MARKER = '# <<< vcli completion <<<'
const SUPPORTED_SHELLS = new Set<SupportedShell>(['zsh', 'bash', 'fish'])

interface CommandDetails {
  path: string[]
  description: string
  options: string[]
  arguments: string[]
  children: string[]
}

export function detectShell(
  env: Record<string, string | undefined> = process.env,
): SupportedShell | undefined {
  const candidate = env.SHELL?.trim()
  if (!candidate) return undefined
  const shell = path.basename(candidate) as SupportedShell
  return SUPPORTED_SHELLS.has(shell) ? shell : undefined
}

export function completionPaths(options: CompletionPathOptions): CompletionPaths {
  const home = options.home ?? homedir()
  const configRoot = options.configRoot ?? path.join(home, '.config')
  const scriptPath = path.join(configRoot, 'vcli', 'completions', `vcli.${options.shell}`)
  const startupPath =
    options.shell === 'zsh'
      ? path.join(home, '.zshrc')
      : options.shell === 'bash'
        ? path.join(home, '.bashrc')
        : path.join(configRoot, 'fish', 'conf.d', 'vcli.fish')
  return { scriptPath, startupPath }
}

export function generateCompletion(program: Command, shell: SupportedShell): string {
  const commands = collectCommands(program)
  if (shell === 'zsh') return zshCompletion(program.name(), commands)
  if (shell === 'bash') return bashCompletion(program.name(), commands)
  return fishCompletion(program.name(), commands)
}

export function installCompletion(
  options: InstallCompletionOptions,
): CompletionPaths & { changed: boolean } {
  const paths = completionPaths(options)
  const script = generateCompletion(options.program, options.shell)
  const startup = managedBlock(paths.scriptPath)
  let changed = false

  changed = writeIfDifferent(paths.scriptPath, script) || changed
  changed = ensureReadable(paths.scriptPath) || changed
  changed =
    writeIfDifferent(
      paths.startupPath,
      updateManagedBlock(readIfPresent(paths.startupPath), startup),
    ) || changed

  return { ...paths, changed }
}

export function uninstallCompletion(options: CompletionPathOptions): { changed: boolean } {
  const paths = completionPaths(options)
  let changed = false
  const startup = readIfPresent(paths.startupPath)
  const withoutBlock = removeManagedBlock(startup)
  if (withoutBlock !== startup) {
    writeFileSync(paths.startupPath, withoutBlock)
    changed = true
  }
  if (existsSync(paths.scriptPath)) {
    if (!statSync(paths.scriptPath).isFile())
      throw new Error(`Completion path is not a file: ${paths.scriptPath}`)
    unlinkSync(paths.scriptPath)
    changed = true
  }
  return { changed }
}

export function completionStatus(options: CompletionPathOptions): CompletionStatus {
  const paths = completionPaths(options)
  return {
    ...paths,
    installed:
      existsSync(paths.scriptPath) &&
      readIfPresent(paths.startupPath).includes(managedBlock(paths.scriptPath)),
  }
}

function collectCommands(program: Command): CommandDetails[] {
  const commands: CommandDetails[] = []
  const visit = (command: Command, parentPath: string[]): void => {
    const children = [...command.commands].sort((left, right) =>
      left.name().localeCompare(right.name()),
    )
    commands.push({
      path: parentPath,
      description: command.description(),
      options: commandOptions(command.options),
      arguments: command.registeredArguments.map((argument) => argument.name()),
      children: children.map((child) => child.name()),
    })
    for (const child of children) visit(child, [...parentPath, child.name()])
  }
  visit(program, [])
  return commands
}

function commandOptions(options: readonly Option[]): string[] {
  return [...new Set(options.flatMap(optionFlags))].sort((left, right) => left.localeCompare(right))
}

function optionFlags(option: Option): string[] {
  return option.flags.match(/--?[A-Za-z0-9][A-Za-z0-9-]*/g) ?? []
}

function zshCompletion(programName: string, commands: CommandDetails[]): string {
  return [
    `#compdef ${programName}`,
    '',
    '__vcli_candidates() {',
    "  local context='' word",
    '  for word in "$@"; do',
    '    case "$context:$word" in',
    ...transitions(commands).map(
      (transition) =>
        `      ${singleQuote(transition.from)}) context=${singleQuote(transition.to)} ;;`,
    ),
    '    esac',
    '  done',
    '  case "$context" in',
    ...commands.map((command) =>
      [
        `    ${singleQuote(command.path.join(' '))})`,
        ...zshCandidates(command, commands).map(
          (candidate) => `      print -rl -- ${singleQuote(candidate)}`,
        ),
        '      ;;',
      ].join('\n'),
    ),
    '  esac',
    '}',
    '',
    '_vcli() {',
    '  local -a candidates entered',
    '  local index',
    '  for (( index = 2; index < CURRENT; index++ )); do',
    '    entered+=("${words[index]}")',
    '  done',
    '  candidates=("${(@f)$(__vcli_candidates "${entered[@]}")}")',
    "  _arguments -C '*::argument:->argument'",
    "  _describe -t candidates 'vcli completion' candidates",
    '}',
    // 由 .zshrc source 加载时只注册，不要在启动时调用 _vcli；
    // 直接调用会触发 "_arguments can only be called from completion function"。
    `compdef _vcli ${programName}`,
    '',
  ].join('\n')
}

function bashCompletion(programName: string, commands: CommandDetails[]): string {
  return [
    '_vcli() {',
    "  local cur candidates context='' word index",
    '  cur="${COMP_WORDS[COMP_CWORD]}"',
    '  for (( index = 1; index < COMP_CWORD; index++ )); do',
    '    word="${COMP_WORDS[index]}"',
    '    case "$context:$word" in',
    ...transitions(commands).map(
      (transition) =>
        `      ${singleQuote(transition.from)}) context=${singleQuote(transition.to)} ;;`,
    ),
    '    esac',
    '  done',
    '  case "$context" in',
    ...commands.map(
      (command) =>
        `    ${singleQuote(command.path.join(' '))}) candidates=${doubleQuote(candidateNames(command).join(' '))} ;;`,
    ),
    '  esac',
    '  COMPREPLY=( $(compgen -W "$candidates" -- "$cur") )',
    '}',
    `complete -F _vcli ${programName}`,
    '',
  ].join('\n')
}

function fishCompletion(programName: string, commands: CommandDetails[]): string {
  const lines = [
    'function __vcli_path_is',
    '  set -l entered (commandline -opc)',
    '  set -e entered[1]',
    '  test (count $entered) -eq (count $argv); or return 1',
    '  for index in (seq (count $argv))',
    '    test "$entered[$index]" = "$argv[$index]"; or return 1',
    '  end',
    '  return 0',
    'end',
    '',
    `complete -c ${programName} -f`,
  ]
  for (const command of commands) {
    const condition = fishQuote(
      `__vcli_path_is${command.path.length > 0 ? ` ${command.path.join(' ')}` : ''}`,
    )
    for (const childName of command.children) {
      const child = commandForPath(commands, [...command.path, childName])
      lines.push(
        `complete -c ${programName} -n ${condition} -a ${fishQuote(childName)} -d ${fishQuote(child?.description || 'command')}`,
      )
    }
    for (const option of command.options) {
      const optionFlag = option.startsWith('--')
        ? ` -l ${option.slice(2)}`
        : ` -s ${option.slice(1)}`
      lines.push(`complete -c ${programName} -n ${condition}${optionFlag} # ${option}`)
    }
    for (const argument of command.arguments)
      lines.push(`complete -c ${programName} -n ${condition} -a ${fishQuote(argument)}`)
  }
  return `${lines.join('\n')}\n`
}

function transitions(commands: CommandDetails[]): Array<{ from: string; to: string }> {
  return commands.flatMap((command) =>
    command.children.map((child) => ({
      from: `${command.path.join(' ')}:${child}`,
      to: [...command.path, child].join(' '),
    })),
  )
}

function candidateNames(command: CommandDetails): string[] {
  return [...command.children, ...command.options, ...command.arguments]
}

function zshCandidates(command: CommandDetails, commands: CommandDetails[]): string[] {
  return [
    ...command.children.map((child) => {
      const childCommand = commandForPath(commands, [...command.path, child])
      return `${child}:${childCommand?.description || 'command'}`
    }),
    ...command.options.map((option) => `${option}:option`),
    ...command.arguments.map((argument) => `${argument}:argument`),
  ]
}

function commandForPath(
  commands: CommandDetails[],
  commandPath: string[],
): CommandDetails | undefined {
  return commands.find(
    (command) =>
      command.path.length === commandPath.length &&
      command.path.every((part, index) => part === commandPath[index]),
  )
}

function singleQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`
}

function doubleQuote(value: string): string {
  return `"${value.replace(/[\\$`"]/g, '\\$&')}"`
}

function fishQuote(value: string): string {
  return `'${value.replace(/'/g, "\\'")}'`
}

function managedBlock(scriptPath: string): string {
  return `${START_MARKER}\nsource "${scriptPath}"\n${END_MARKER}`
}

function readIfPresent(file: string): string {
  return existsSync(file) ? readFileSync(file, 'utf8') : ''
}

function writeIfDifferent(file: string, content: string): boolean {
  if (readIfPresent(file) === content) return false
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o755 })
  writeFileSync(file, content, { mode: 0o644 })
  return true
}

function ensureReadable(file: string): boolean {
  if ((statSync(file).mode & 0o444) !== 0) return false
  chmodSync(file, 0o644)
  return true
}

function updateManagedBlock(content: string, replacement: string): string {
  const range = managedRange(content)
  if (range) return `${content.slice(0, range.start)}${replacement}${content.slice(range.end)}`
  if (!content) return `${replacement}\n`
  return `${content}\n\n${replacement}\n`
}

function removeManagedBlock(content: string): string {
  const range = managedRange(content)
  if (!range) return content
  const suffix = content.slice(range.end)
  const afterBlock = suffix.startsWith('\r\n')
    ? suffix.slice(2)
    : suffix.startsWith('\n')
      ? suffix.slice(1)
      : suffix
  const beforeBlock = content.slice(0, range.start)
  const restoredPrefix = beforeBlock.endsWith('\r\n\r\n')
    ? beforeBlock.slice(0, -4)
    : beforeBlock.endsWith('\n\n')
      ? beforeBlock.slice(0, -2)
      : beforeBlock
  return `${restoredPrefix}${afterBlock}`
}

function managedRange(content: string): { start: number; end: number } | undefined {
  const start = content.indexOf(START_MARKER)
  if (start < 0) return undefined
  const endMarker = content.indexOf(END_MARKER, start + START_MARKER.length)
  if (endMarker < 0) return undefined
  return { start, end: endMarker + END_MARKER.length }
}
