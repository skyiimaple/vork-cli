import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  completionStatusResult,
  doctorExitCode,
  fixDoctorIssues,
  runDoctor,
  type DoctorDependencies,
  type DoctorConfigResolution,
  type DoctorResult,
} from '../src/services/doctor.js'

const API_KEY = 'doctor-test-secret-key'

interface Fixture {
  root: string
  cwd: string
  xdg: string
  globalConfig: string
  projectConfig: string
}

function withFixture(run: (fixture: Fixture) => Promise<void> | void): Promise<void> | void {
  const root = mkdtempSync(path.join(tmpdir(), 'vcli-doctor-'))
  const cwd = path.join(root, 'repository')
  const xdg = path.join(root, 'xdg')
  const fixture = {
    root,
    cwd,
    xdg,
    globalConfig: path.join(xdg, 'vcli', 'config.json'),
    projectConfig: path.join(cwd, '.vclirc.json'),
  }
  mkdirSync(path.join(cwd, '.git'), { recursive: true })
  mkdirSync(path.join(root, 'bin'), { recursive: true })
  mkdirSync(path.join(root, 'dist', 'src'), { recursive: true })
  writeFileSync(path.join(root, 'bin', 'vcli'), '#!/usr/bin/env node\n')
  writeFileSync(path.join(root, 'dist', 'src', 'index.js'), 'export {};\n')

  const result = run(fixture)
  if (result && typeof (result as Promise<void>).then === 'function') {
    return (result as Promise<void>).finally(() => rmSync(root, { recursive: true, force: true }))
  }
  rmSync(root, { recursive: true, force: true })
}

function writeGlobalConfig(
  fixture: Fixture,
  ai: Record<string, string> = {
    apiKey: API_KEY,
    model: 'doctor-model',
    baseURL: 'https://api.example.test/',
  },
): void {
  mkdirSync(path.dirname(fixture.globalConfig), { recursive: true, mode: 0o700 })
  writeFileSync(fixture.globalConfig, JSON.stringify({ version: 1, ai }), { mode: 0o600 })
  chmodSync(path.dirname(fixture.globalConfig), 0o700)
  chmodSync(fixture.globalConfig, 0o600)
}

function completion(
  severity: DoctorResult['severity'] = 'pass',
): DoctorDependencies['completionStatus'] {
  return async () => ({
    id: 'shell.completion',
    category: 'shell',
    severity,
    message: severity === 'pass' ? 'Completion installed' : 'Completion missing',
    fixable: severity !== 'pass',
  })
}

function dependencies(
  fixture: Fixture,
  overrides: Partial<DoctorDependencies> = {},
): DoctorDependencies {
  return {
    nodeVersion: 'v22.1.0',
    inspectExecutableEntry: () => ({
      entryPath: path.join(fixture.root, 'bin', 'vcli'),
      targetPath: path.join(fixture.root, 'dist', 'src', 'index.js'),
      currentBuildPath: path.join(fixture.root, 'dist', 'src', 'index.js'),
    }),
    cwd: fixture.cwd,
    env: { XDG_CONFIG_HOME: fixture.xdg, SHELL: '/bin/zsh' },
    commandExists: (name) => name === 'git' || name === 'npm',
    getOriginUrl: () => 'git@github.com:example/vork-cli.git',
    fetch: async () =>
      new Response(JSON.stringify({ data: [{ id: 'doctor-model' }] }), { status: 200 }),
    completionStatus: completion(),
    ...overrides,
  }
}

function result(results: DoctorResult[], id: string): DoctorResult {
  const found = results.find((item) => item.id === id)
  assert.ok(found, `missing doctor result ${id}`)
  return found
}

test('reports supported Node 22 and rejects Node 21 while continuing other checks', async () =>
  withFixture(async (fixture) => {
    writeGlobalConfig(fixture)
    const node22 = await runDoctor(dependencies(fixture))
    const node21 = await runDoctor(dependencies(fixture, { nodeVersion: 'v21.9.0' }))

    assert.equal(result(node22, 'runtime.node-version').severity, 'pass')
    assert.equal(result(node21, 'runtime.node-version').severity, 'failure')
    assert.ok(node21.some((item) => item.id === 'ai.models-api'))
  }))

test('reports whether the vcli executable exists and targets the current build', async () =>
  withFixture(async (fixture) => {
    writeGlobalConfig(fixture)
    const valid = await runDoctor(dependencies(fixture))
    const missing = await runDoctor(
      dependencies(fixture, {
        inspectExecutableEntry: () => ({
          entryPath: path.join(fixture.root, 'bin', 'missing-vcli'),
          targetPath: path.join(fixture.root, 'dist', 'src', 'index.js'),
          currentBuildPath: path.join(fixture.root, 'dist', 'src', 'index.js'),
        }),
      }),
    )
    const stale = await runDoctor(
      dependencies(fixture, {
        inspectExecutableEntry: () => ({
          entryPath: path.join(fixture.root, 'bin', 'vcli'),
          targetPath: path.join(fixture.root, 'old-dist', 'src', 'index.js'),
          currentBuildPath: path.join(fixture.root, 'dist', 'src', 'index.js'),
        }),
      }),
    )

    assert.equal(result(valid, 'runtime.executable-entry').severity, 'pass')
    assert.equal(result(missing, 'runtime.executable-entry').severity, 'failure')
    assert.equal(result(stale, 'runtime.executable-entry').severity, 'failure')
  }))

test('converts configuration path discovery errors to a result and continues independent checks', async () =>
  withFixture(async (fixture) => {
    writeGlobalConfig(fixture)
    const results = await runDoctor({
      ...dependencies(fixture),
      resolveDoctorConfig: () => {
        throw new Error('injected path discovery failure')
      },
    })

    assert.equal(result(results, 'configuration.paths').severity, 'failure')
    assert.ok(results.some((item) => item.id === 'development.git'))
    assert.ok(results.some((item) => item.id === 'shell.current'))
  }))

test('uses one injected configuration resolution for diagnostics and repairs', async () =>
  withFixture(async (fixture) => {
    writeGlobalConfig(fixture)
    const configDirectory = path.join(fixture.root, 'alternate-config', 'vcli')
    const configFile = path.join(configDirectory, 'config.json')
    mkdirSync(configDirectory, { recursive: true, mode: 0o755 })
    writeFileSync(configFile, JSON.stringify({ version: 1 }), { mode: 0o644 })
    chmodSync(configDirectory, 0o755)
    chmodSync(configFile, 0o644)
    const resolveDoctorConfig = (): DoctorConfigResolution => ({
      paths: { global: configFile },
      config: {
        value: {
          version: 1,
          ai: { apiKey: API_KEY, model: 'doctor-model', baseURL: 'https://api.example.test' },
        },
        origins: {},
      },
    })
    const initial = await runDoctor(dependencies(fixture, { resolveDoctorConfig }))
    const repaired = await fixDoctorIssues(initial, dependencies(fixture, { resolveDoctorConfig }))

    assert.equal(result(initial, 'configuration.global-config-directory-mode').severity, 'failure')
    assert.equal(result(initial, 'configuration.global-config-file-mode').severity, 'failure')
    assert.equal(result(repaired, 'configuration.global-config-directory-mode').severity, 'pass')
    assert.equal(result(repaired, 'configuration.global-config-file-mode').severity, 'pass')
  }))

test('reports valid and malformed unified configuration without short-circuiting', async () =>
  withFixture(async (fixture) => {
    writeGlobalConfig(fixture)
    assert.equal(
      result(await runDoctor(dependencies(fixture)), 'configuration.config').severity,
      'pass',
    )

    writeFileSync(fixture.globalConfig, '{')
    const results = await runDoctor(dependencies(fixture))
    assert.equal(result(results, 'configuration.config').severity, 'failure')
    assert.ok(results.some((item) => item.id === 'development.git'))
  }))

test('marks insecure vcli-owned configuration permissions as fixable', async () =>
  withFixture(async (fixture) => {
    writeGlobalConfig(fixture)
    chmodSync(path.dirname(fixture.globalConfig), 0o755)
    chmodSync(fixture.globalConfig, 0o644)

    const results = await runDoctor(dependencies(fixture))
    assert.deepEqual(
      [
        result(results, 'configuration.global-config-directory-mode'),
        result(results, 'configuration.global-config-file-mode'),
      ].map((item) => [item.severity, item.fixable]),
      [
        ['failure', true],
        ['failure', true],
      ],
    )
  }))

test('reports a sensitive project configuration key as a failure', async () =>
  withFixture(async (fixture) => {
    writeGlobalConfig(fixture)
    writeFileSync(fixture.projectConfig, JSON.stringify({ version: 1, ai: { apiKey: API_KEY } }))

    assert.equal(
      result(await runDoctor(dependencies(fixture)), 'configuration.project-sensitive-key')
        .severity,
      'failure',
    )
  }))

test('reports Git and remote availability independently', async () =>
  withFixture(async (fixture) => {
    writeGlobalConfig(fixture)
    const results = await runDoctor(
      dependencies(fixture, {
        commandExists: (name) => name === 'npm',
        getOriginUrl: () => undefined,
      }),
    )

    assert.equal(result(results, 'development.git').severity, 'failure')
    assert.equal(result(results, 'development.git-remote').severity, 'warning')
  }))

test('reports every supported package manager and warns only when none are available', async () =>
  withFixture(async (fixture) => {
    writeGlobalConfig(fixture)
    const available = await runDoctor(
      dependencies(fixture, { commandExists: (name) => name === 'git' || name === 'pnpm' }),
    )
    const unavailable = await runDoctor(dependencies(fixture, { commandExists: () => false }))

    for (const manager of ['npm', 'pnpm', 'yarn', 'bun']) {
      assert.ok(available.some((item) => item.id === `development.package-manager.${manager}`))
    }
    assert.equal(result(available, 'development.package-managers').severity, 'pass')
    assert.equal(result(unavailable, 'development.package-managers').severity, 'warning')
  }))

test('checks supported shells and delegates completion status, while unknown shells warn', async () =>
  withFixture(async (fixture) => {
    writeGlobalConfig(fixture)
    const present = await runDoctor(dependencies(fixture))
    const missing = await runDoctor(
      dependencies(fixture, { completionStatus: completion('warning') }),
    )
    const unknown = await runDoctor(
      dependencies(fixture, { env: { XDG_CONFIG_HOME: fixture.xdg, SHELL: '/bin/nu' } }),
    )

    assert.equal(result(present, 'shell.current').severity, 'pass')
    assert.equal(result(missing, 'shell.completion').fixable, true)
    assert.equal(result(unknown, 'shell.current').severity, 'warning')
    assert.equal(
      unknown.some((item) => item.id === 'shell.completion'),
      false,
    )
  }))

test('warns when no API key is configured and never exposes supplied secrets in messages', async () =>
  withFixture(async (fixture) => {
    writeGlobalConfig(fixture, { model: 'doctor-model', baseURL: 'https://api.example.test' })
    const results = await runDoctor(dependencies(fixture))

    assert.equal(result(results, 'ai.api-key').severity, 'warning')
    assert.equal(
      results.some((item) => item.message.includes(API_KEY)),
      false,
    )
  }))

test('redacts API keys returned by an injected diagnostic adapter', async () =>
  withFixture(async (fixture) => {
    writeGlobalConfig(fixture)
    const results = await runDoctor(
      dependencies(fixture, {
        completionStatus: async () => ({
          id: 'shell.completion',
          category: 'shell',
          severity: 'warning',
          message: `Unexpected adapter detail: ${API_KEY}`,
          fixable: false,
        }),
      }),
    )

    assert.equal(
      results.some((item) => item.message.includes(API_KEY)),
      false,
    )
  }))

test('classifies timeout and connection errors as AI warnings', async () =>
  withFixture(async (fixture) => {
    writeGlobalConfig(fixture)
    const timeout = await runDoctor(
      dependencies(fixture, {
        fetch: async () => {
          throw new DOMException('The operation timed out', 'TimeoutError')
        },
      }),
    )
    const connection = await runDoctor(
      dependencies(fixture, {
        fetch: async () => {
          throw new TypeError('getaddrinfo ENOTFOUND api.example.test')
        },
      }),
    )

    assert.equal(result(timeout, 'ai.models-api').severity, 'warning')
    assert.equal(result(connection, 'ai.models-api').severity, 'warning')
  }))

test('classifies authentication errors as failures and validates model presence from /models', async () =>
  withFixture(async (fixture) => {
    writeGlobalConfig(fixture)
    const unauthenticated = await runDoctor(
      dependencies(fixture, {
        fetch: async () => new Response('', { status: 401 }),
      }),
    )
    const forbidden = await runDoctor(
      dependencies(fixture, {
        fetch: async () => new Response('', { status: 403 }),
      }),
    )
    const absent = await runDoctor(
      dependencies(fixture, {
        fetch: async () =>
          new Response(JSON.stringify({ data: [{ id: 'other-model' }] }), { status: 200 }),
      }),
    )
    const present = await runDoctor(dependencies(fixture))

    assert.equal(result(unauthenticated, 'ai.models-api').severity, 'failure')
    assert.equal(result(forbidden, 'ai.models-api').severity, 'failure')
    assert.equal(result(absent, 'ai.models-api').severity, 'failure')
    assert.equal(result(present, 'ai.models-api').severity, 'pass')
  }))

test('probes the configured models endpoint with a bearer token and five-second timeout', async () =>
  withFixture(async (fixture) => {
    writeGlobalConfig(fixture)
    let url = ''
    let authorization = ''
    let timeout: AbortSignal | null = null
    await runDoctor(
      dependencies(fixture, {
        fetch: async (input, init) => {
          url = String(input)
          authorization = new Headers(init?.headers).get('authorization') ?? ''
          timeout = init?.signal ?? null
          return new Response(JSON.stringify({ data: [{ id: 'doctor-model' }] }), { status: 200 })
        },
      }),
    )

    assert.equal(url, 'https://api.example.test/models')
    assert.equal(authorization, `Bearer ${API_KEY}`)
    assert.ok(timeout)
  }))

test('maps completion inspection to a pass or a fixable warning for doctor', () => {
  assert.deepEqual(completionStatusResult({ shell: 'zsh', installed: true, upToDate: true }), {
    id: 'shell.completion',
    category: 'shell',
    severity: 'pass',
    message: 'zsh 补全已安装且为最新。',
    fixable: false,
  })
  const missing = completionStatusResult({ shell: 'bash', installed: false, upToDate: false })
  assert.equal(missing.severity, 'warning')
  assert.equal(missing.fixable, true)
  const stale = completionStatusResult({ shell: 'fish', installed: true, upToDate: false })
  assert.equal(stale.severity, 'warning')
  assert.equal(stale.fixable, true)
})

test('returns zero for passing and warning reports, and one for failures', () => {
  assert.equal(
    doctorExitCode([
      { id: 'warning', category: 'ai', severity: 'warning', message: '', fixable: false },
    ]),
    0,
  )
  assert.equal(
    doctorExitCode([
      { id: 'failure', category: 'ai', severity: 'failure', message: '', fixable: false },
    ]),
    1,
  )
})

test('fixes only the explicit vcli-owned allowlist and reruns diagnostics', async () =>
  withFixture(async (fixture) => {
    writeGlobalConfig(fixture)
    chmodSync(path.dirname(fixture.globalConfig), 0o755)
    chmodSync(fixture.globalConfig, 0o644)
    writeFileSync(path.join(path.dirname(fixture.globalConfig), '.vcli-tmp-stale'), 'stale')
    const initial = await runDoctor(
      dependencies(fixture, { completionStatus: completion('warning') }),
    )
    const repaired: string[] = []
    const after = await fixDoctorIssues(initial, {
      ...dependencies(fixture, { completionStatus: completion() }),
      repairCompletion: (shell) => {
        repaired.push(shell)
      },
    })

    assert.equal(result(after, 'configuration.global-config-directory-mode').severity, 'pass')
    assert.equal(result(after, 'configuration.global-config-file-mode').severity, 'pass')
    assert.equal(result(after, 'configuration.vcli-temp-files').severity, 'pass')
    assert.deepEqual(repaired, ['zsh'])
    await assert.rejects(
      fixDoctorIssues(
        [
          {
            id: 'configuration.delete-everything',
            category: 'configuration',
            severity: 'failure',
            message: '',
            fixable: true,
          },
        ],
        dependencies(fixture),
      ),
      /Unknown doctor fix ID/,
    )
  }))
