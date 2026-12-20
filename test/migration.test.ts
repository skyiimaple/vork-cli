import assert from 'node:assert/strict'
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
import { migrateScliConfig } from '../src/scripts/migrate-scli.js'

function withTemp(run: (root: string) => void): void {
  const root = mkdtempSync(path.join(tmpdir(), 'vcli-migration-'))
  try {
    run(root)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

function writeJson(file: string, value: unknown, mode = 0o600): void {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, { mode })
  chmodSync(path.dirname(file), 0o700)
  chmodSync(file, mode)
}

test('旧扁平配置转换为版本化统一配置并清理空旧目录', () =>
  withTemp((root) => {
    const oldPath = path.join(root, 'scli', 'config.json')
    const newPath = path.join(root, 'vcli', 'config.json')
    writeJson(oldPath, { apiKey: 'secret-key', model: 'deepseek-v4-flash' })

    const result = migrateScliConfig({ oldPath, newPath })
    assert.equal(result.status, 'migrated')
    if (result.status !== 'migrated') return

    assert.equal(result.newPath, newPath)
    assert.deepEqual(JSON.parse(readFileSync(newPath, 'utf8')), {
      version: 1,
      ai: { apiKey: 'secret-key', model: 'deepseek-v4-flash' },
    })
    assert.equal(statSync(path.dirname(newPath)).mode & 0o777, 0o700)
    assert.equal(statSync(newPath).mode & 0o777, 0o600)
    assert.equal(existsSync(oldPath), false)
    assert.equal(existsSync(path.dirname(oldPath)), false)
  }))

test('目标已有新配置时新值优先，旧值只补缺', () =>
  withTemp((root) => {
    const oldPath = path.join(root, 'scli', 'config.json')
    const newPath = path.join(root, 'vcli', 'config.json')
    writeJson(oldPath, { apiKey: 'old-key', model: 'old-model', baseURL: 'https://legacy.test' })
    writeJson(newPath, {
      version: 1,
      ai: { apiKey: 'new-key', model: 'new-model' },
      editor: 'cursor',
    })

    const result = migrateScliConfig({ oldPath, newPath })
    assert.equal(result.status, 'migrated')
    assert.deepEqual(JSON.parse(readFileSync(newPath, 'utf8')), {
      version: 1,
      ai: {
        apiKey: 'new-key',
        model: 'new-model',
        baseURL: 'https://legacy.test',
      },
      editor: 'cursor',
    })
    assert.equal(existsSync(oldPath), false)
  }))

test('就地升级扁平 vcli 配置时先备份再写入', () =>
  withTemp((root) => {
    const configPath = path.join(root, 'vcli', 'config.json')
    writeJson(configPath, { apiKey: 'inplace-key', model: 'inplace-model' })

    const result = migrateScliConfig({ oldPath: configPath, newPath: configPath })
    assert.equal(result.status, 'migrated')
    if (result.status !== 'migrated') return

    assert.ok(result.backupPath)
    assert.equal(existsSync(result.backupPath!), true)
    assert.deepEqual(JSON.parse(readFileSync(result.backupPath!, 'utf8')), {
      apiKey: 'inplace-key',
      model: 'inplace-model',
    })
    assert.deepEqual(JSON.parse(readFileSync(configPath, 'utf8')), {
      version: 1,
      ai: { apiKey: 'inplace-key', model: 'inplace-model' },
    })
    assert.equal(statSync(result.backupPath!).mode & 0o777, 0o600)
  }))

test('已是统一格式时返回 already 且不改写', () =>
  withTemp((root) => {
    const configPath = path.join(root, 'vcli', 'config.json')
    const original = { version: 1, ai: { apiKey: 'keep-key', model: 'keep-model' } }
    writeJson(configPath, original)

    const result = migrateScliConfig({ oldPath: configPath, newPath: configPath })
    assert.equal(result.status, 'already')
    assert.deepEqual(JSON.parse(readFileSync(configPath, 'utf8')), original)
  }))

test('缺少旧文件时返回 not-found 且不创建新文件', () =>
  withTemp((root) => {
    const oldPath = path.join(root, 'scli', 'config.json')
    const newPath = path.join(root, 'vcli', 'config.json')

    const result = migrateScliConfig({ oldPath, newPath })
    assert.equal(result.status, 'not-found')
    assert.equal(existsSync(newPath), false)
    assert.equal(existsSync(oldPath), false)
  }))

test('旧 JSON 无效时失败并保留原文件', () =>
  withTemp((root) => {
    const oldPath = path.join(root, 'scli', 'config.json')
    const newPath = path.join(root, 'vcli', 'config.json')
    mkdirSync(path.dirname(oldPath), { recursive: true })
    writeFileSync(oldPath, '{broken')

    const result = migrateScliConfig({ oldPath, newPath })
    assert.equal(result.status, 'failed')
    if (result.status !== 'failed') return
    assert.match(result.message, /无法解析旧配置/)
    assert.equal(result.oldPath, oldPath)
    assert.equal(readFileSync(oldPath, 'utf8'), '{broken')
    assert.equal(existsSync(newPath), false)
  }))

test('目标新配置无效时失败并保留旧文件', () =>
  withTemp((root) => {
    const oldPath = path.join(root, 'scli', 'config.json')
    const newPath = path.join(root, 'vcli', 'config.json')
    writeJson(oldPath, { apiKey: 'old-key' })
    mkdirSync(path.dirname(newPath), { recursive: true })
    writeFileSync(newPath, '{broken-new')

    const result = migrateScliConfig({ oldPath, newPath })
    assert.equal(result.status, 'failed')
    if (result.status !== 'failed') return
    assert.match(result.message, /目标配置/)
    assert.deepEqual(JSON.parse(readFileSync(oldPath, 'utf8')), { apiKey: 'old-key' })
    assert.equal(readFileSync(newPath, 'utf8'), '{broken-new')
  }))

test('迁移输出与消息从不打印密钥明文', () =>
  withTemp((root) => {
    const oldPath = path.join(root, 'scli', 'config.json')
    const newPath = path.join(root, 'vcli', 'config.json')
    const secret = 'never-print-this-secret-key'
    writeJson(oldPath, { apiKey: secret, model: 'deepseek-v4-flash' })

    const result = migrateScliConfig({ oldPath, newPath })
    assert.equal(result.status, 'migrated')
    assert.doesNotMatch(JSON.stringify(result), new RegExp(secret))
  }))
