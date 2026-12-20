import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const currentDir = path.dirname(fileURLToPath(import.meta.url))
const cliPath = path.resolve(currentDir, '../src/index.js')

interface Fixture {
  root: string
  repo: string
  outside: string
  xdg: string
}

function makeFixture(): Fixture {
  const root = mkdtempSync(path.join(tmpdir(), 'vcli-config-command-'))
  const repo = path.join(root, 'repository')
  const outside = path.join(root, 'outside')
  mkdirSync(path.join(repo, '.git'), { recursive: true })
  mkdirSync(outside, { recursive: true })
  return { root, repo, outside, xdg: path.join(root, 'xdg') }
}

function withFixture(run: (fixture: Fixture) => void): void {
  const fixture = makeFixture()
  try {
    run(fixture)
  } finally {
    rmSync(fixture.root, { recursive: true, force: true })
  }
}

function runCli(
  args: string[],
  fixture: Fixture,
  options: { cwd?: string; env?: Record<string, string> } = {},
) {
  const env = { ...process.env }
  delete env.DEEPSEEK_API_KEY
  delete env.DEEPSEEK_MODEL
  delete env.DEEPSEEK_BASE_URL
  return spawnSync(process.execPath, [cliPath, ...args], {
    cwd: options.cwd ?? fixture.outside,
    encoding: 'utf8',
    env: { ...env, XDG_CONFIG_HOME: fixture.xdg, ...options.env },
  })
}

test('config help exposes every subcommand', () =>
  withFixture((fixture) => {
    const result = runCli(['config', '--help'], fixture)
    assert.equal(result.status, 0)
    assert.match(result.stdout, /list[\s\S]*get[\s\S]*set[\s\S]*unset[\s\S]*path/)
  }))

test('config get reads the default model', () =>
  withFixture((fixture) => {
    const result = runCli(['config', 'get', 'ai.model'], fixture)
    assert.equal(result.status, 0)
    assert.match(result.stdout, /deepseek-v4-flash/)
  }))

test('config set writes project config and unset removes the value', () =>
  withFixture((fixture) => {
    assert.equal(
      runCli(['config', 'set', 'ai.model', 'project-model'], fixture, { cwd: fixture.repo }).status,
      0,
    )
    const file = path.join(fixture.repo, '.vclirc.json')
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).ai.model, 'project-model')

    assert.equal(runCli(['config', 'unset', 'ai.model'], fixture, { cwd: fixture.repo }).status, 0)
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).ai, undefined)
  }))

test('config requires global scope for API keys and writes them globally when explicit', () =>
  withFixture((fixture) => {
    const local = runCli(['config', 'set', 'ai.apiKey', 'secret'], fixture, { cwd: fixture.repo })
    assert.equal(local.status, 1)
    assert.match(local.stderr, /--global/)

    assert.equal(
      runCli(['config', 'set', 'ai.apiKey', 'secret', '--global'], fixture, { cwd: fixture.repo })
        .status,
      0,
    )
    const file = path.join(fixture.xdg, 'vcli', 'config.json')
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).ai.apiKey, 'secret')
  }))

test('config refuses to unset API keys from default or explicit local scope', () =>
  withFixture((fixture) => {
    assert.equal(
      runCli(['config', 'set', 'ai.apiKey', 'secret', '--global'], fixture, { cwd: fixture.repo })
        .status,
      0,
    )
    const file = path.join(fixture.xdg, 'vcli', 'config.json')

    const defaultScope = runCli(['config', 'unset', 'ai.apiKey'], fixture, { cwd: fixture.repo })
    assert.equal(defaultScope.status, 1)
    assert.match(defaultScope.stderr, /--global/)
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).ai.apiKey, 'secret')

    const localScope = runCli(['config', 'unset', 'ai.apiKey', '--local'], fixture, {
      cwd: fixture.repo,
    })
    assert.equal(localScope.status, 1)
    assert.match(localScope.stderr, /--global/)
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).ai.apiKey, 'secret')
  }))

test('config parser errors use Chinese corrective usage guidance', () =>
  withFixture((fixture) => {
    const result = runCli(['config', 'get'], fixture)
    assert.equal(result.status, 1)
    assert.match(result.stderr, /缺少必填参数.*key/)
    assert.match(result.stderr, /vcli config.*--help/)
    assert.doesNotMatch(result.stderr, /error: missing required argument/)
  }))

test('config list masks environment secrets and reports origins on request', () =>
  withFixture((fixture) => {
    const masked = runCli(['config', 'list'], fixture, { env: { DEEPSEEK_API_KEY: 'secret' } })
    assert.equal(masked.status, 0)
    assert.doesNotMatch(masked.stdout, /secret/)
    assert.match(masked.stdout, /\*\*\*/)

    const origins = runCli(['config', 'list', '--show-origin'], fixture)
    assert.equal(origins.status, 0)
    assert.match(origins.stdout, /ai\.model.*default/)
  }))

test('config path prints resolved paths', () =>
  withFixture((fixture) => {
    const result = runCli(['config', 'path'], fixture, { cwd: fixture.repo })
    assert.equal(result.status, 0)
    assert.match(
      result.stdout,
      new RegExp(
        path.join(fixture.xdg, 'vcli', 'config.json').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
      ),
    )
    assert.match(
      result.stdout,
      new RegExp(path.join(fixture.repo, '.vclirc.json').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
    )
  }))

test('config rejects local writes outside Git and conflicting scope flags', () =>
  withFixture((fixture) => {
    const outside = runCli(['config', 'set', 'editor', 'vim', '--local'], fixture)
    assert.equal(outside.status, 1)
    assert.match(outside.stderr, /Git/)

    const conflicting = runCli(['config', 'set', 'editor', 'vim', '--global', '--local'], fixture, {
      cwd: fixture.repo,
    })
    assert.equal(conflicting.status, 1)
    assert.match(conflicting.stderr, /不能同时/)
  }))
