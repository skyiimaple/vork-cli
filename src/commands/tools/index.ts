import type { Command } from 'commander'
import { Option } from 'commander'
import {
  formatJson,
  minifyJson,
  encodeBase64Utf8,
  decodeBase64Utf8,
  hashText,
  parseTimestamp,
  generateUuidBatch,
  ok,
  type Result,
  type HashAlgorithm,
} from '@telosia/core'

function output(result: Result<unknown>, json: boolean): void {
  if (json) console.log(JSON.stringify(result))
  else if (result.ok)
    console.log(
      typeof result.value === 'string' ? result.value : JSON.stringify(result.value, null, 2),
    )
  else console.error(`${result.error.code}: ${result.error.message}`)
  if (!result.ok) process.exitCode = 1
}

export default {
  register(program: Command): void {
    const tools = program.command('tools').description('使用共享核心的本地开发工具')
    tools
      .command('json <input>')
      .description('格式化 JSON')
      .option('--minify', '压缩 JSON')
      .option('--json', '输出核心 Result JSON')
      .action((input: string, options: { minify?: boolean; json?: boolean }) =>
        output(options.minify ? minifyJson(input) : formatJson(input), !!options.json),
      )
    tools
      .command('base64 <input>')
      .description('UTF-8 Base64 编解码')
      .option('--decode', '解码')
      .option('--json', '输出核心 Result JSON')
      .action((input: string, options: { decode?: boolean; json?: boolean }) =>
        output(
          options.decode ? decodeBase64Utf8(input) : ok(encodeBase64Utf8(input)),
          !!options.json,
        ),
      )
    tools
      .command('hash <input>')
      .description('计算文本哈希')
      .addOption(
        new Option('--algorithm <algorithm>')
          .choices(['SHA-1', 'SHA-256', 'SHA-384', 'SHA-512'])
          .default('SHA-256'),
      )
      .option('--json', '输出核心 Result JSON')
      .action(async (input: string, options: { algorithm: HashAlgorithm; json?: boolean }) =>
        output(await hashText(input, options.algorithm), !!options.json),
      )
    tools
      .command('timestamp <input>')
      .description('转换时间戳')
      .addOption(
        new Option('--unit <unit>').choices(['seconds', 'milliseconds']).default('seconds'),
      )
      .option('--json', '输出核心 Result JSON')
      .action((input: string, options: { unit: 'seconds' | 'milliseconds'; json?: boolean }) =>
        output(parseTimestamp(input, options.unit), !!options.json),
      )
    tools
      .command('uuid')
      .description('生成 UUID v4')
      .option('--count <count>', '生成数量 (1-100)', '1')
      .option('--json', '输出核心 Result JSON')
      .action((options: { count: string; json?: boolean }) =>
        output(generateUuidBatch(Number(options.count)), !!options.json),
      )
  },
}
