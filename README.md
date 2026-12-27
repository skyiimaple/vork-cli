# vork-cli (`@vorkkit/cli`)

使用 TypeScript 与 Commander 构建的个人 CLI 工具，唯一可执行命令为 `vcli`，集成 DeepSeek AI 问答/对话、统一配置管理、环境诊断、Shell 补全以及 `@vorkkit/core` 共享工具子命令。

- **包名 / 命令**：`@vorkkit/cli` / `vcli`
- **仓库**：<https://github.com/skyiimaple/vork-cli>
- **运行要求**：Node.js >= 22 / pnpm `10.33.3`

## 架构概览

![vork-cli 架构图](./docs/architecture.svg)

## 安装方式

本地构建并全局链接：

```bash
pnpm install
pnpm build
pnpm link --global
```

全局安装（发布后）：

```bash
pnpm install -g @vorkkit/cli
```

## 快速上手

```bash
vcli --help
vcli ai config
vcli ai ask "解释 TypeScript 泛型"
vcli ai chat --model deepseek-v4-pro
vcli config list --show-origin
vcli doctor --fix
vcli completion install
```

## 命令速查表

| 命令 | 常用参数 / 子命令 | 作用 |
| --- | --- | --- |
| `vcli ai config` | 交互式配置 | 配置 DeepSeek API Key 与默认模型 |
| `vcli ai ask "<问题>"` | `--model`、`--raw` | 单次问答（默认渲染终端 Markdown，`--raw` 实时流式输出原文） |
| `vcli ai chat` | `--model`、`--system`、`--raw` | 连续对话（内置 `/model deepseek-v4-flash`、`/model deepseek-v4-pro`、`/exit`、`/quit`） |
| `vcli config` | `list [--show-origin]`、`get`、`set`、`unset`、`path`（支持 `--global` / `--local`） | 读写统一配置（Git 仓库内默认写项目配置，仓库外默认写全局配置） |
| `vcli doctor` | `--fix` | 诊断环境；`--fix` 仅修复 vcli 自身配置权限、临时文件与补全安装 |
| `vcli completion` | `zsh` / `bash` / `fish` / `install [--shell ...]` / `uninstall` | 输出、幂等安装或卸载 Shell 自动补全 |
| `vcli tools` | `json`、`base64`、`hash`、`timestamp`、`uuid`（支持 `--json`） | 调用 `@vorkkit/core` 执行纯计算，`--json` 输出 `Result` JSON |
| `vcli create <name>` | — | 创建项目脚手架 |
| `vcli git status` | — | 查看 Git 状态 |
| `vcli hello <name>` | — | 示例问候命令 |

### `tools` 使用示例

```bash
vcli tools json '{"name":"vork"}' --json
vcli tools base64 '你好'
vcli tools hash hello --algorithm SHA-256 --json
vcli tools timestamp 0 --unit milliseconds --json
vcli tools uuid --count 2 --json
```

核心校验失败时退出码为 `1`；Commander 参数错误同样非零退出。

## 配置与数据目录

配置按以下优先级合并（后者覆盖前者）：

```text
内置默认值 → 全局配置 → 项目配置 → 环境变量 → 当前命令行参数
```

| 项 / 环境变量 | 说明 |
| --- | --- |
| `~/.config/vcli/config.json` | 全局配置文件（目录权限 `0700`，文件权限 `0600`）；`ai.apiKey` 仅允许放在此文件或环境变量中 |
| `<git-root>/.vclirc.json` | 项目级配置（禁止写入 `ai.apiKey`） |
| `DEEPSEEK_API_KEY` | DeepSeek API Key（优先级高于全局配置文件） |
| `DEEPSEEK_MODEL` | 默认模型（默认 `deepseek-v4-flash`） |
| `DEEPSEEK_BASE_URL` | 自定义 API 地址（默认 `https://api.deepseek.com`） |

### 从旧扁平配置迁移

若仍有旧版 `{ apiKey, model }` 扁平配置，可手动执行一次迁移（不会自动运行）：

```bash
pnpm migrate:legacy
```

迁移会先备份并校验新文件权限为 `0600`，失败时不覆盖原文件，且只打印路径不打印密钥。

## 本地开发与测试

| 命令 | 说明 |
| --- | --- |
| `pnpm build` | TypeScript 编译输出 `dist/` |
| `pnpm typecheck` | 执行 `tsc --noEmit` 类型检查 |
| `pnpm start` | 构建并运行 `node dist/src/index.js` |
| `pnpm test` | 构建并运行 `node --test dist/test/**/*.test.js` |
| `pnpm migrate:legacy` | 执行一次性旧配置迁移脚本 |

## 关联项目

- `vork-core`：提供 `vcli tools` 所需的 `@vorkkit/core` 通用算法包
