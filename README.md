# vork-cli (`@vorkkit/cli`)

简体中文 | [English](./README.en.md)

基于 TypeScript 与 Commander 构建的个人开发 CLI 工具，唯一可执行命令为 `vcli`，集成 DeepSeek AI 问答与对话、分层配置管理、环境诊断、Shell 自动补全，以及基于 `@vorkkit/core` 的纯计算工具子命令。

- **包名 / 命令**：`@vorkkit/cli` / `vcli`
- **源码仓库**：<https://github.com/skyiimaple/vork-cli>
- **运行要求**：Node.js `>= 22` / pnpm `10.33.3`

## 架构概览

![vork-cli 架构图](./docs/architecture.svg)

## 安装方式

全局安装：

```bash
pnpm install -g @vorkkit/cli
```

本地源码构建并链接：

```bash
pnpm install
pnpm build
pnpm link --global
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

| 命令 | 常用参数 / 子命令 | 说明 |
| --- | --- | --- |
| `vcli ai config` | 交互式引导 | 配置 DeepSeek API Key 与默认模型 |
| `vcli ai ask "<问题>"` | `--model`、`--raw` | 单次 AI 问答（默认终端 Markdown 渲染，`--raw` 实时流式原文） |
| `vcli ai chat` | `--model`、`--system`、`--raw` | 连续多轮对话（内置 `/model`、`/exit`、`/quit`） |
| `vcli config` | `list [--show-origin]`、`get`、`set`、`unset`、`path`（`--global` / `--local`） | 读写统一配置（Git 仓库内默认项目级，仓库外默认全局级） |
| `vcli doctor` | `--fix` | 诊断环境；`--fix` 仅修复 vcli 自身配置权限、临时文件与补全脚本 |
| `vcli completion` | `zsh` / `bash` / `fish` / `install` / `uninstall` | 输出、幂等安装或卸载 Shell 自动补全 |
| `vcli tools` | `json`、`base64`、`hash`、`timestamp`、`uuid`（`--json`） | 调用 `@vorkkit/core` 执行纯计算，`--json` 输出统一 `Result` JSON |
| `vcli create <name>` | — | 创建项目脚手架 |
| `vcli git status` | — | 查看当前仓库 Git 状态 |

### `vcli tools` 示例

```bash
vcli tools json '{"name":"vork"}' --json
vcli tools base64 encode "hello"
vcli tools uuid
```

## 本地开发与常用脚本

| 命令 | 说明 |
| --- | --- |
| `pnpm build` | 编译 TypeScript 到 `dist/` |
| `pnpm typecheck` | 运行 `tsc --noEmit` 类型检查 |
| `pnpm start` | 构建并执行 `dist/src/index.js` |
| `pnpm test` | 构建并运行 Node 内置测试套件 |
| `pnpm migrate:legacy` | 执行旧版 `scli` 配置迁移脚本 |

## 关联项目

- `vork-core`（`@vorkkit/core`）：提供 `vcli tools` 底层纯计算能力
