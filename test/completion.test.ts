import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { Command } from 'commander'
import {
  completionPaths,
  completionStatus,
  detectShell,
  generateCompletion,
  installCompletion,
  uninstallCompletion,
  type SupportedShell,
} from '../src/services/completion.js'

const START_MARKER = '# >>> vcli completion >>>'
const END_MARKER = '# <<< vcli completion <<<'

function completionProgram(): Command {
  const program = new Command().name('vcli').version('1.0.0')
  program.command('config').option('--show-origin', 'show setting origin')
  const ai = program.command('ai')
  ai.command('ask').argument('<question...>', 'question').option('-m, --model <model>', 'model')
  ai.command('chat').option('--raw', 'raw output')
  return program
}

function withGeneratedScript(
  shell: 'bash' | 'zsh',
  script: string,
  run: (scriptPath: string) => void,
): void {
  const root = mkdtempSync(path.join(tmpdir(), 'vcli-completion-script-'))
  const scriptPath = path.join(root, `vcli.${shell}`)
  try {
    writeFileSync(scriptPath, script)
    run(scriptPath)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

function bashCandidates(script: string, entered: string[]): string[] {
  let output = ''
  withGeneratedScript('bash', script, (scriptPath) => {
    const result = spawnSync(
      'bash',
      [
        '-c',
        `source "$1"\nCOMP_WORDS=(vcli ${entered.join(' ')} '')\nCOMP_CWORD=${entered.length + 1}\n_vcli\nprintf '%s\\n' "\${COMPREPLY[@]}"`,
        'completion',
        scriptPath,
      ],
      { encoding: 'utf8' },
    )
    assert.equal(result.status, 0, result.stderr)
    output = result.stdout
  })
  return output
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((candidate) => candidate.split(':', 1)[0])
}

function zshCandidates(script: string, entered: string[]): string[] {
  let output = ''
  withGeneratedScript('zsh', script, (scriptPath) => {
    const result = spawnSync(
      'zsh',
      [
        '-fc',
        `compdef() { : }\nsource "$1"\n_arguments() { state=argument; return 0 }\n_describe() { local candidateName="\${@: -1}"; print -rl -- \${(P)candidateName} }\nwords=(vcli ${entered.join(' ')} '')\nCURRENT=${entered.length + 2}\n_vcli`,
        'completion',
        scriptPath,
      ],
      { encoding: 'utf8' },
    )
    assert.equal(result.status, 0, result.stderr)
    output = result.stdout
  })
  return output
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((candidate) => candidate.split(':', 1)[0])
}

function withHome(run: (home: string) => void): void {
  const home = mkdtempSync(path.join(tmpdir(), 'vcli-completion-'))
  try {
    run(home)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

test('detects supported shell executables from SHELL', () => {
  assert.equal(detectShell({ SHELL: '/bin/zsh' }), 'zsh')
  assert.equal(detectShell({ SHELL: '/usr/local/bin/fish' }), 'fish')
  assert.equal(detectShell({ SHELL: '/bin/tcsh' }), undefined)
})

test('generates completion candidates from nested Commander commands, options, and arguments', () => {
  const program = completionProgram()
  const expectations: Record<SupportedShell, RegExp[]> = {
    zsh: [
      /_arguments/,
      /_describe/,
      /compdef _vcli vcli/,
      /vcli/,
      /config/,
      /ai/,
      /ask/,
      /--model/,
      /--show-origin/,
      /--version/,
      /-V/,
    ],
    bash: [
      /complete -F _vcli vcli/,
      /vcli/,
      /config/,
      /ai/,
      /ask/,
      /--model/,
      /--show-origin/,
      /--version/,
      /-V/,
    ],
    fish: [
      /complete -c vcli/,
      /vcli/,
      /config/,
      /ai/,
      /ask/,
      /--model/,
      /--show-origin/,
      /--version/,
      /-V/,
    ],
  }

  for (const shell of Object.keys(expectations) as SupportedShell[]) {
    const script = generateCompletion(program, shell)
    for (const expected of expectations[shell])
      assert.match(script, expected, `${shell} omits ${expected}`)
  }
  assert.doesNotMatch(generateCompletion(program, 'zsh'), /_vcli "\$@"/)
})

test('keeps completion candidates scoped to the entered Commander path for every shell', () => {
  const program = completionProgram()
  const bash = generateCompletion(program, 'bash')
  const zsh = generateCompletion(program, 'zsh')
  const fish = generateCompletion(program, 'fish')

  for (const candidates of [bashCandidates(bash, ['ai']), zshCandidates(zsh, ['ai'])]) {
    assert.ok(candidates.includes('ask'))
    assert.ok(candidates.includes('chat'))
    assert.equal(candidates.includes('--model'), false)
    assert.equal(candidates.includes('-m'), false)
  }
  for (const candidates of [
    bashCandidates(bash, ['ai', 'ask']),
    zshCandidates(zsh, ['ai', 'ask']),
  ]) {
    assert.ok(candidates.includes('--model'))
    assert.ok(candidates.includes('-m'))
    assert.equal(candidates.includes('chat'), false)
  }
  assert.ok(bashCandidates(bash, []).includes('--version'))
  assert.ok(zshCandidates(zsh, []).includes('-V'))

  const fishAsk = fish.split('\n').find((line) => line.includes("-a 'ask'"))
  const fishModel = fish.split('\n').find((line) => line.endsWith('# --model'))
  const fishVersion = fish.split('\n').find((line) => line.endsWith('# --version'))
  assert.match(fishAsk ?? '', /-n '__vcli_path_is ai'/)
  assert.match(fishModel ?? '', /-n '__vcli_path_is ai ask'/)
  assert.match(fishVersion ?? '', /-n '__vcli_path_is'/)
  assert.doesNotMatch(fish, /__fish_seen_subcommand_from/)
})

test('zsh 脚本在 source 时只注册补全且不调用 _arguments', () => {
  const script = generateCompletion(completionProgram(), 'zsh')
  withGeneratedScript('zsh', script, (scriptPath) => {
    const result = spawnSync(
      'zsh',
      [
        '-fc',
        `
      emulate -L zsh
      autoload -Uz compinit
      compinit -C -d /tmp/vcli-zcompdump-$$
      source "$1"
      print -r -- ok
    `,
        'completion',
        scriptPath,
      ],
      { encoding: 'utf8' },
    )
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /ok/)
    assert.doesNotMatch(result.stderr, /can only be called from completion function/)
  })
})

test('installs scripts and an idempotent managed startup block for every shell', () =>
  withHome((home) => {
    for (const shell of ['zsh', 'bash', 'fish'] as SupportedShell[]) {
      const paths = completionPaths({ shell, home })
      const unrelated = path.join(home, `${shell}-unrelated`)
      writeFileSync(unrelated, 'leave me alone\n')
      if (shell !== 'fish') {
        mkdirSync(path.dirname(paths.startupPath), { recursive: true })
        writeFileSync(paths.startupPath, 'before\n')
      }

      const first = installCompletion({ program: completionProgram(), shell, home })
      const firstStartup = readFileSync(paths.startupPath, 'utf8')
      const firstScript = readFileSync(paths.scriptPath, 'utf8')
      const second = installCompletion({ program: completionProgram(), shell, home })

      assert.deepEqual(first, {
        scriptPath: paths.scriptPath,
        startupPath: paths.startupPath,
        changed: true,
      })
      assert.equal(second.changed, false)
      assert.equal(readFileSync(paths.startupPath, 'utf8'), firstStartup)
      assert.equal((firstStartup.match(new RegExp(START_MARKER, 'g')) ?? []).length, 1)
      assert.match(
        firstStartup,
        new RegExp(paths.scriptPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
      )
      assert.match(firstScript, /vcli/)
      assert.ok((statSync(paths.scriptPath).mode & 0o444) !== 0)
      assert.equal(readFileSync(unrelated, 'utf8'), 'leave me alone\n')
    }
  }))

test('repairs a stale block and uninstalls only vcli-owned completion content', () =>
  withHome((home) => {
    for (const shell of ['zsh', 'bash', 'fish'] as SupportedShell[]) {
      const paths = completionPaths({ shell, home })
      mkdirSync(path.dirname(paths.startupPath), { recursive: true })
      writeFileSync(
        paths.startupPath,
        `before\n${START_MARKER}\nsource /stale/vcli\n${END_MARKER}\nafter\n`,
      )
      mkdirSync(path.dirname(paths.scriptPath), { recursive: true })
      writeFileSync(paths.scriptPath, 'stale completion\n')

      const repaired = installCompletion({ program: completionProgram(), shell, home })
      const installedStartup = readFileSync(paths.startupPath, 'utf8')
      assert.equal(repaired.changed, true)
      assert.equal(
        installedStartup,
        `before\n${START_MARKER}\n${shell === 'fish' ? `source "${paths.scriptPath}"` : `source "${paths.scriptPath}"`}\n${END_MARKER}\nafter\n`,
      )

      const removed = uninstallCompletion({ shell, home })
      assert.equal(removed.changed, true)
      assert.equal(readFileSync(paths.startupPath, 'utf8'), 'before\nafter\n')
      assert.equal(existsSync(paths.scriptPath), false)
    }
  }))

test('reports completion installed only when its script and managed startup block are present', () =>
  withHome((home) => {
    const paths = completionPaths({ shell: 'zsh', home })
    assert.deepEqual(completionStatus({ shell: 'zsh', home }), { ...paths, installed: false })

    installCompletion({ program: completionProgram(), shell: 'zsh', home })
    assert.deepEqual(completionStatus({ shell: 'zsh', home }), { ...paths, installed: true })

    writeFileSync(paths.startupPath, 'unmanaged startup content\n')
    assert.deepEqual(completionStatus({ shell: 'zsh', home }), { ...paths, installed: false })
  }))

test('restores an rc file with no trailing newline after uninstalling an appended block', () =>
  withHome((home) => {
    const paths = completionPaths({ shell: 'bash', home })
    writeFileSync(paths.startupPath, 'export PATH=/custom/bin')

    installCompletion({ program: completionProgram(), shell: 'bash', home })
    uninstallCompletion({ shell: 'bash', home })

    assert.equal(readFileSync(paths.startupPath, 'utf8'), 'export PATH=/custom/bin')
  }))
