import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { formatJson, encodeBase64Utf8, hashText, parseTimestamp } from '@telosia/core'

const cli = fileURLToPath(new URL('../src/index.js', import.meta.url))
function run(args: string[]) {
  return spawnSync(process.execPath, [cli, 'tools', ...args], { encoding: 'utf8' })
}
function result(args: string[]) {
  const response = run([...args, '--json'])
  assert.equal(response.status, 0, response.stderr)
  assert.equal(response.stderr, '')
  const value = JSON.parse(response.stdout)
  assert.equal('status' in value, false)
  return value
}

test('tools adapter returns shared core results without HTTP wrappers', async () => {
  assert.deepEqual(result(['json', '{"x":1}']), formatJson('{"x":1}'))
  assert.deepEqual(result(['base64', '你好']), { ok: true, value: encodeBase64Utf8('你好') })
  assert.deepEqual(result(['base64', '5L2g5aW9', '--decode']), { ok: true, value: '你好' })
  assert.deepEqual(result(['hash', 'hello']), await hashText('hello', 'SHA-256'))
  assert.deepEqual(result(['timestamp', '1.001']), parseTimestamp('1.001', 'seconds'))
  const uuids = result(['uuid', '--count', '2'])
  assert.equal(uuids.value.length, 2)
  for (const uuid of uuids.value)
    assert.match(uuid, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
})

test('tools domain and argument errors exit nonzero', () => {
  for (const args of [
    ['json', '{'],
    ['base64', '!!!', '--decode'],
    ['timestamp', 'no'],
    ['uuid', '--count', '0'],
  ]) {
    const response = run([...args, '--json'])
    assert.equal(response.status, 1)
    assert.equal(JSON.parse(response.stdout).ok, false)
  }
  for (const args of [
    ['json'],
    ['hash', 'x', '--algorithm', 'invalid'],
    ['timestamp', '0', '--unit', 'invalid'],
  ]) {
    const response = run(args)
    assert.notEqual(response.status, 0)
    assert.match(response.stderr, /error:/)
  }
})
