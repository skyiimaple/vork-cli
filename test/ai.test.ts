import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  createConversation,
  consumeDeepSeekStream,
  parseChatInput,
  renderMarkdown,
  resolveAiSettings,
  resolveModel,
} from '../src/services/ai.js'
import { DEFAULT_CONFIG } from '../src/config/schema.js'

async function* streamParts(parts: Array<Record<string, unknown>>) {
  for (const part of parts) yield part
}

interface ConfigFixture {
  root: string
  xdg: string
}

function withConfigFixture(run: (fixture: ConfigFixture) => void): void {
  const root = mkdtempSync(path.join(tmpdir(), 'vcli-ai-settings-'))
  const cwd = process.cwd()
  const fixture = { root, xdg: path.join(root, 'xdg') }

  try {
    process.chdir(root)
    run(fixture)
  } finally {
    process.chdir(cwd)
    rmSync(root, { recursive: true, force: true })
  }
}

function writeGlobalAiConfig(
  fixture: ConfigFixture,
  ai: { apiKey: string; model: string; baseURL: string },
): void {
  const file = path.join(fixture.xdg, 'vcli', 'config.json')
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify({ version: 1, ai }))
}

test('AI 设置按命令行、环境变量和统一配置的优先级解析', () => {
  assert.deepEqual(
    resolveAiSettings({
      config: {
        version: 1,
        ai: {
          apiKey: 'file-key',
          model: 'file-model',
          baseURL: 'https://file.test',
        },
      },
      env: {
        DEEPSEEK_API_KEY: 'env-key',
        DEEPSEEK_MODEL: 'env-model',
      },
      cliModel: 'cli-model',
    }),
    {
      apiKey: 'env-key',
      model: 'cli-model',
      baseURL: 'https://file.test',
    },
  )
})

test('没有命令行模型时环境变量模型覆盖统一配置模型', () =>
  withConfigFixture((fixture) => {
    writeGlobalAiConfig(fixture, {
      apiKey: 'file-key',
      model: 'file-model',
      baseURL: 'https://file.test',
    })

    assert.deepEqual(
      resolveAiSettings({
        env: { XDG_CONFIG_HOME: fixture.xdg, DEEPSEEK_MODEL: 'env-model' },
      }),
      {
        apiKey: 'file-key',
        model: 'env-model',
        baseURL: 'https://file.test',
      },
    )
  }))

test('没有环境变量时使用提供的统一配置 API Key 和模型', () =>
  withConfigFixture((fixture) => {
    assert.deepEqual(
      resolveAiSettings({
        config: {
          version: 1,
          ai: {
            apiKey: 'file-key',
            model: 'file-model',
            baseURL: 'https://file.test',
          },
        },
        env: { XDG_CONFIG_HOME: fixture.xdg },
      }),
      {
        apiKey: 'file-key',
        model: 'file-model',
        baseURL: 'https://file.test',
      },
    )
  }))

test('统一配置未设置模型和地址时使用内置默认值', () =>
  withConfigFixture((fixture) => {
    assert.deepEqual(
      resolveAiSettings({
        env: { XDG_CONFIG_HOME: fixture.xdg, DEEPSEEK_API_KEY: 'env-key' },
      }),
      {
        apiKey: 'env-key',
        model: 'deepseek-v4-flash',
        baseURL: 'https://api.deepseek.com',
      },
    )
  }))

test('省略 config 参数时从隔离的统一全局配置加载 AI 设置', () =>
  withConfigFixture((fixture) => {
    writeGlobalAiConfig(fixture, {
      apiKey: 'stored-key',
      model: 'stored-model',
      baseURL: 'https://stored.test',
    })

    assert.deepEqual(resolveAiSettings({ env: { XDG_CONFIG_HOME: fixture.xdg } }), {
      apiKey: 'stored-key',
      model: 'stored-model',
      baseURL: 'https://stored.test',
    })
  }))

test('缺少 DeepSeek API Key 时给出 vcli 配置指引', () => {
  assert.throws(
    () => resolveAiSettings({ config: DEFAULT_CONFIG, env: {} }),
    (error) => {
      assert.match(String(error), /vcli ai config/)
      assert.match(String(error), /export DEEPSEEK_API_KEY=/)
      return true
    },
  )
})

test('解析模型不要求同时配置 API Key', () => {
  assert.equal(resolveModel('cli-model', {}, DEFAULT_CONFIG), 'cli-model')
})

test('/model 命令在连续对话中切换模型', () => {
  assert.deepEqual(parseChatInput('/model deepseek-v4-pro'), {
    type: 'model',
    model: 'deepseek-v4-pro',
  })
})

test('/exit 和 /quit 都能退出连续对话', () => {
  assert.deepEqual(parseChatInput('/exit'), { type: 'exit' })
  assert.deepEqual(parseChatInput('/quit'), { type: 'exit' })
})

test('连续对话保留用户问题和模型回答', () => {
  const conversation = createConversation('你是一名 TypeScript 专家')
  conversation.addUserMessage('什么是泛型？')
  conversation.addAssistantMessage('泛型用于表达可复用的类型关系。')

  assert.deepEqual(conversation.messages, [
    { role: 'system', content: '你是一名 TypeScript 专家' },
    { role: 'user', content: '什么是泛型？' },
    { role: 'assistant', content: '泛型用于表达可复用的类型关系。' },
  ])
})

test('流式回答输出文本片段并返回完整回答', async () => {
  const tokens: string[] = []
  const answer = await consumeDeepSeekStream(
    streamParts([
      { type: 'text-delta', text: '你' },
      { type: 'text-delta', text: '好' },
      { type: 'finish', finishReason: 'stop' },
    ]),
    (token) => tokens.push(token),
  )

  assert.equal(answer, '你好')
  assert.deepEqual(tokens, ['你', '好'])
})

test('流式回答遇到 SDK 错误时向调用方抛出', async () => {
  const apiError = new Error('连接 DeepSeek 失败')
  await assert.rejects(
    consumeDeepSeekStream(streamParts([{ type: 'error', error: apiError }]), () => {}),
    apiError,
  )
})

test('Markdown 回答渲染为终端文本而不暴露格式标记', () => {
  const output = renderMarkdown('**重点**\n\n- **模型**：`deepseek-v4-flash`')

  assert.doesNotMatch(output, /\*\*/)
  assert.doesNotMatch(output, /`/)
  assert.match(output, /重点/)
  assert.match(output, /deepseek-v4-flash/)
})
