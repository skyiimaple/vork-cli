import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_CONFIG,
  environmentOverlay,
  getConfigValue,
  maskConfig,
  setConfigValue,
  unsetConfigValue,
  validateConfig,
  type ConfigKey,
} from '../src/config/schema.js'

test('defines the built-in DeepSeek defaults', () => {
  assert.equal(DEFAULT_CONFIG.ai?.model, 'deepseek-v4-flash')
  assert.equal(DEFAULT_CONFIG.ai?.baseURL, 'https://api.deepseek.com')
})

test('validates known config fields and rejects invalid shapes', () => {
  assert.deepEqual(validateConfig({ version: 1, packageManager: 'pnpm' }, 'project'), {
    version: 1,
    packageManager: 'pnpm',
  })
  assert.throws(() => validateConfig({ version: 2 }, 'global'), /version/)
  assert.throws(() => validateConfig({ version: 1, ai: [] }, 'global'), /ai/)
  assert.throws(() => validateConfig({ version: 1, editor: ' ' }, 'global'), /非空/)
  assert.throws(
    () => validateConfig({ version: 1, ai: { baseURL: 'ftp://example.test' } }, 'global'),
    /HTTP/,
  )
  assert.throws(
    () => validateConfig({ version: 1, packageManger: 'npm' }, 'global'),
    /packageManager/,
  )
  assert.throws(
    () => validateConfig({ version: 1, packageManager: 'pip' }, 'global'),
    /npm.*pnpm.*yarn.*bun/,
  )
})

test('rejects API keys in project config with global-scope guidance', () => {
  assert.throws(
    () => validateConfig({ version: 1, ai: { apiKey: 'secret' } }, 'project'),
    /--global/,
  )
})

test('gets, sets, and unsets every public dotted key without mutating input', () => {
  const initial = { version: 1 as const }
  const values: Record<ConfigKey, string> = {
    'ai.apiKey': 'secret',
    'ai.model': 'model',
    'ai.baseURL': 'https://example.test',
    editor: 'vim',
    packageManager: 'yarn',
  }

  for (const [key, value] of Object.entries(values) as Array<[ConfigKey, string]>) {
    const updated = setConfigValue(initial, key, value)
    assert.equal(getConfigValue(updated, key), value)
    assert.deepEqual(initial, { version: 1 })
    assert.deepEqual(unsetConfigValue(updated, key), { version: 1 })
  }
})

test('masks sensitive API keys without changing the original config', () => {
  const config = { version: 1 as const, ai: { apiKey: 'secret-value' } }
  assert.equal(maskConfig(config).ai?.apiKey, 'se***ue')
  assert.equal(config.ai.apiKey, 'secret-value')
})

test('maps DeepSeek environment variables to config fields', () => {
  assert.deepEqual(
    environmentOverlay({
      DEEPSEEK_API_KEY: 'env-key',
      DEEPSEEK_MODEL: 'env-model',
      DEEPSEEK_BASE_URL: 'https://example.test',
    }),
    { ai: { apiKey: 'env-key', model: 'env-model', baseURL: 'https://example.test' } },
  )
})
