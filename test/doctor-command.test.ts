import assert from 'node:assert/strict'
import { Command } from 'commander'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { getConfigPaths } from '../src/config/paths.js'
import { loadConfig } from '../src/config/store.js'
import type { DoctorDependencies } from '../src/services/doctor.js'

const API_KEY = 'doctor-command-secret-key'
interface Fixture {
  root: string
  home: string
  xdg: string
  cwd: string
  globalConfig: string
}

function withFixture(run: (fixture: Fixture) => Promise<void>): Promise<void> {
  const root = mkdtempSync(path.join(tmpdir(), 'vcli-doctor-command-'))
  const fixture = {
    root,
    home: path.join(root, 'home'),
    xdg: path.join(root, 'xdg'),
    cwd: path.join(root, 'repository'),
    globalConfig: path.join(root, 'xdg', 'vcli', 'config.json'),
  }
  mkdirSync(fixture.home, { recursive: true })
  mkdirSync(path.join(fixture.cwd, '.git'), { recursive: true })

  return run(fixture).finally(() => rmSync(root, { recursive: true, force: true }))
}

function dependencies(fixture: Fixture): DoctorDependencies {
  const env = {
    HOME: fixture.home,
    XDG_CONFIG_HOME: fixture.xdg,
    SHELL: '/bin/zsh',
    DEEPSEEK_API_KEY: API_KEY,
    DEEPSEEK_MODEL: 'doctor-command-model',
    DEEPSEEK_BASE_URL: 'https://doctor-command.test',
  }
  const currentBuildPath = path.resolve('dist/src/index.js')
  return {
    nodeVersion: 'v22.0.0',
    inspectExecutableEntry: () => ({
      entryPath: currentBuildPath,
      targetPath: currentBuildPath,
      currentBuildPath,
    }),
    cwd: fixture.cwd,
    env,
    commandExists: (name) => name === 'git' || name === 'npm',
    getOriginUrl: () => undefined,
    fetch: async (input, init) => {
      assert.equal(String(input), 'https://doctor-command.test/models')
      assert.equal(new Headers(init?.headers).get('authorization'), `Bearer ${API_KEY}`)
      return new Response(JSON.stringify({ data: [{ id: 'doctor-command-model' }] }), {
        status: 200,
      })
    },
    completionStatus: async () => ({
      id: 'shell.completion',
      category: 'shell',
      severity: 'warning',
      message: 'Shell completion diagnostics are pending.',
      fixable: false,
    }),
    resolveDoctorConfig: (context) => ({
      paths: getConfigPaths(context),
      config: loadConfig(context),
    }),
  }
}

interface DoctorCommandModule {
  registerDoctorCommand(program: Command, createDependencies: () => DoctorDependencies): void
}

async function runDoctorCommand(
  fixture: Fixture,
  args: string[] = [],
): Promise<{ output: string; exitCode: string | number | null | undefined }> {
  const modulePath = '../src/commands/doctor/index.js'
  const { registerDoctorCommand } = (await import(modulePath)) as DoctorCommandModule
  const output: string[] = []
  const log = console.log
  const previousExitCode = process.exitCode
  try {
    console.log = (...values: unknown[]) => output.push(values.join(' '))
    const program = new Command().name('vcli')
    registerDoctorCommand(program, () => dependencies(fixture))
    await program.parseAsync(['node', 'vcli', 'doctor', ...args])
    return { output: output.join('\n'), exitCode: process.exitCode }
  } finally {
    console.log = log
    process.exitCode = previousExitCode
  }
}

function writeGlobalConfig(fixture: Fixture, mode: number): void {
  mkdirSync(path.dirname(fixture.globalConfig), { recursive: true, mode })
  writeFileSync(fixture.globalConfig, JSON.stringify({ version: 1 }), { mode })
  chmodSync(path.dirname(fixture.globalConfig), mode)
  chmodSync(fixture.globalConfig, mode)
}

test('doctor renders all categories, treats warnings as success, and redacts the API key', async () =>
  withFixture(async (fixture) => {
    writeGlobalConfig(fixture, 0o700)
    chmodSync(fixture.globalConfig, 0o600)
    const result = await runDoctorCommand(fixture)

    assert.equal(result.exitCode, 0)
    for (const category of ['Runtime', 'Configuration', 'Development', 'AI', 'Shell']) {
      assert.match(result.output, new RegExp(category))
    }
    assert.match(result.output, /!/)
    assert.doesNotMatch(result.output, new RegExp(API_KEY))
  }))

test('doctor returns status one when a diagnostic fails without exposing the API key', async () =>
  withFixture(async (fixture) => {
    writeGlobalConfig(fixture, 0o700)
    chmodSync(fixture.globalConfig, 0o600)
    writeFileSync(
      path.join(fixture.cwd, '.vclirc.json'),
      JSON.stringify({ version: 1, ai: { apiKey: API_KEY } }),
    )
    const result = await runDoctorCommand(fixture)

    assert.equal(result.exitCode, 1)
    assert.match(result.output, /✗/)
    assert.doesNotMatch(result.output, new RegExp(API_KEY))
  }))

test('doctor --fix names and repairs only safe vcli-owned configuration targets before rechecking', async () =>
  withFixture(async (fixture) => {
    writeGlobalConfig(fixture, 0o755)
    const stale = path.join(path.dirname(fixture.globalConfig), '.vcli-tmp-stale')
    writeFileSync(stale, 'stale')
    const result = await runDoctorCommand(fixture, ['--fix'])

    assert.equal(result.exitCode, 0)
    for (const target of [
      'configuration.global-config-directory-mode',
      'configuration.global-config-file-mode',
      'configuration.vcli-temp-files',
    ]) {
      assert.match(result.output, new RegExp(`Attempting fix: ${target}`))
    }
    assert.match(result.output, /Rechecking after fixes/)
    assert.equal(statSync(path.dirname(fixture.globalConfig)).mode & 0o777, 0o700)
    assert.equal(statSync(fixture.globalConfig).mode & 0o777, 0o600)
    assert.equal(existsSync(stale), false)
    assert.deepEqual(JSON.parse(readFileSync(fixture.globalConfig, 'utf8')), { version: 1 })
  }))
