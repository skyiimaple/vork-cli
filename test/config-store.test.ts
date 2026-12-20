import assert from 'node:assert/strict'
import {
  chmodSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { findGitRoot, getConfigPaths } from '../src/config/paths.js'
import { loadConfig, resolveWriteScope, updateConfig, writeConfig } from '../src/config/store.js'

function makeFixture(): {
  root: string
  repo: string
  nested: string
  outside: string
  xdg: string
} {
  const root = mkdtempSync(path.join(tmpdir(), 'vcli-config-store-'))
  const repo = path.join(root, 'repository')
  const nested = path.join(repo, 'packages', 'example')
  const outside = path.join(root, 'outside')
  const xdg = path.join(root, 'xdg')
  mkdirSync(path.join(repo, '.git'), { recursive: true })
  mkdirSync(nested, { recursive: true })
  mkdirSync(outside, { recursive: true })
  return { root, repo, nested, outside, xdg }
}

function withFixture(run: (fixture: ReturnType<typeof makeFixture>) => void): void {
  const fixture = makeFixture()
  try {
    run(fixture)
  } finally {
    rmSync(fixture.root, { recursive: true, force: true })
  }
}

test('discovers global and repository config paths from a nested directory', () =>
  withFixture(({ repo, nested, xdg }) => {
    const paths = getConfigPaths({ cwd: nested, env: { XDG_CONFIG_HOME: xdg } })
    assert.equal(paths.global, path.join(xdg, 'vcli', 'config.json'))
    assert.equal(paths.project, path.join(repo, '.vclirc.json'))
    assert.equal(paths.gitRoot, repo)
  }))

test('recognizes a git worktree marker file while walking parents', () =>
  withFixture(({ repo, nested }) => {
    rmSync(path.join(repo, '.git'), { recursive: true })
    writeFileSync(path.join(repo, '.git'), 'gitdir: /tmp/worktree-gitdir\n')
    assert.equal(findGitRoot(nested), repo)
  }))

test('loads defaults and applies every config layer with leaf origins', () =>
  withFixture(({ repo, nested, xdg }) => {
    mkdirSync(path.join(xdg, 'vcli'), { recursive: true })
    writeFileSync(
      path.join(xdg, 'vcli', 'config.json'),
      JSON.stringify({
        version: 1,
        ai: { apiKey: 'global-key', model: 'global-model' },
        packageManager: 'pnpm',
      }),
    )
    writeFileSync(
      path.join(repo, '.vclirc.json'),
      JSON.stringify({
        version: 1,
        ai: { model: 'project-model' },
        editor: 'code',
      }),
    )

    const resolved = loadConfig({
      cwd: nested,
      env: {
        XDG_CONFIG_HOME: xdg,
        DEEPSEEK_API_KEY: 'environment-key',
        DEEPSEEK_MODEL: 'environment-model',
        DEEPSEEK_BASE_URL: 'https://environment.example.test',
      },
      cli: { ai: { model: 'cli-model' } },
    })

    assert.deepEqual(resolved.value, {
      version: 1,
      ai: {
        apiKey: 'environment-key',
        model: 'cli-model',
        baseURL: 'https://environment.example.test',
      },
      editor: 'code',
      packageManager: 'pnpm',
    })
    assert.deepEqual(resolved.origins, {
      'ai.apiKey': 'environment',
      'ai.model': 'cli',
      'ai.baseURL': 'environment',
      editor: 'project',
      packageManager: 'global',
    })
  }))

test('attributes untouched built-in values to defaults', () =>
  withFixture(({ outside, xdg }) => {
    const resolved = loadConfig({ cwd: outside, env: { XDG_CONFIG_HOME: xdg } })
    assert.equal(resolved.value.ai?.model, 'deepseek-v4-flash')
    assert.equal(resolved.origins['ai.model'], 'default')
    assert.equal(resolved.origins['ai.baseURL'], 'default')
  }))

test('reports a malformed config with its absolute path and parser position', () =>
  withFixture(({ outside, xdg }) => {
    const file = path.join(xdg, 'vcli', 'config.json')
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, '{\n')

    assert.throws(
      () => loadConfig({ cwd: outside, env: { XDG_CONFIG_HOME: xdg } }),
      (error: unknown) => {
        assert.ok(error instanceof Error)
        assert.match(error.message, new RegExp(file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
        assert.match(error.message, /(position|line|column)/i)
        return true
      },
    )
  }))

test('chooses local scope in a repository and global scope elsewhere', () =>
  withFixture(({ repo, outside }) => {
    assert.equal(resolveWriteScope({ cwd: repo }, {}), 'local')
    assert.equal(resolveWriteScope({ cwd: outside }, {}), 'global')
    assert.throws(() => resolveWriteScope({ cwd: outside }, { local: true }), /Git/)
    assert.throws(() => resolveWriteScope({ cwd: repo }, { local: true, global: true }), /不能同时/)
  }))

test('writes global config atomically with private modes and a final newline', () =>
  withFixture(({ outside, xdg }) => {
    const context = { cwd: outside, env: { XDG_CONFIG_HOME: xdg } }
    const file = path.join(xdg, 'vcli', 'config.json')

    writeConfig({ version: 1, editor: 'vim' }, 'global', context)
    assert.equal(statSync(path.dirname(file)).mode & 0o777, 0o700)
    assert.equal(statSync(file).mode & 0o777, 0o600)
    assert.match(readFileSync(file, 'utf8'), /\n$/)

    chmodSync(file, 0o644)
    updateConfig('ai.apiKey', 'private-key', 'global', context)
    assert.equal(statSync(file).mode & 0o777, 0o600)
    assert.equal(loadConfig(context).value.ai?.apiKey, 'private-key')
  }))

test('refuses to overwrite malformed global config through the public writer', () =>
  withFixture(({ outside, xdg }) => {
    const context = { cwd: outside, env: { XDG_CONFIG_HOME: xdg } }
    const file = path.join(xdg, 'vcli', 'config.json')
    const malformed = '{\n'
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, malformed)

    assert.throws(
      () => writeConfig({ version: 1, editor: 'vim' }, 'global', context),
      /无法解析配置文件/,
    )
    assert.equal(readFileSync(file, 'utf8'), malformed)
  }))

test('keeps the original config and cleans its temp file when rename fails', () =>
  withFixture(({ outside, xdg }) => {
    const context = { cwd: outside, env: { XDG_CONFIG_HOME: xdg } }
    const file = path.join(xdg, 'vcli', 'config.json')
    writeConfig({ version: 1, editor: 'before' }, 'global', context)
    const original = readFileSync(file, 'utf8')

    assert.throws(
      () =>
        writeConfig({ version: 1, editor: 'after' }, 'global', context, {
          renameSync() {
            throw new Error('injected rename failure')
          },
        }),
      /injected rename failure/,
    )
    assert.equal(readFileSync(file, 'utf8'), original)
    assert.equal(
      readdirSync(path.dirname(file)).some((entry) => entry.startsWith('.vcli-tmp-')),
      false,
    )
  }))

test('rejects local API keys and updates a global API key', () =>
  withFixture(({ repo, xdg }) => {
    const context = { cwd: repo, env: { XDG_CONFIG_HOME: xdg } }
    assert.throws(() => updateConfig('ai.apiKey', 'secret', 'local', context), /--global/)
    updateConfig('ai.apiKey', 'secret', 'global', context)
    assert.equal(loadConfig(context).value.ai?.apiKey, 'secret')
  }))
