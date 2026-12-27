<div align="center">

# vork-cli

个人开发命令行工具 · `@vorkkit/cli` (`vcli`)

[快速上手](#快速上手) · [命令速查](#命令与开发脚本) · [源码仓库](https://github.com/skyiimaple/vork-cli) · **简体中文** | [English](./README.en.md)

<br />

<img alt="vork-cli 架构图" src="./docs/architecture.svg" width="100%" />

<sub>基于 TypeScript 与 Commander · 集成 DeepSeek AI 对话、分层配置、环境诊断与 @vorkkit/core 工具集</sub>

</div>

<br />

## 核心特性

- **DeepSeek AI 问答与对话**：支持单次问答（`vcli ai ask`）与多轮交互对话（`vcli ai chat`），默认终端 Markdown 渲染，支持 `--raw` 实时流式原文。
- **分层配置与环境自检**：`vcli config` 自动区分项目级与全局配置，`vcli doctor --fix` 诊断并安全修复本地配置权限、临时文件与补全脚本。
- **内置纯计算工具集**：`vcli tools` 直接调用 `@vorkkit/core` 执行 JSON、Base64、Hash、时间戳与 UUID 计算，支持 `--json` 输出统一 `Result` 结构。
- **Shell 自动补全与脚手架**：支持 `zsh` / `bash` / `fish` 一键安装与卸载补全脚本，内置 `vcli create` 与 `vcli git status`。

## 快速上手

```bash
pnpm install -g @vorkkit/cli
```

```bash
vcli --help
vcli ai config
vcli ai ask "解释 TypeScript 泛型"
vcli ai chat --model deepseek-v4-pro
vcli config list --show-origin
vcli doctor --fix
vcli completion install
```

> 运行要求：Node.js `>= 22` / pnpm `10.33.3`。本地源码链接可执行 `pnpm install && pnpm build && pnpm link --global`。

## 命令与开发脚本

<details>
<summary>查看完整命令速查表与 tools 示例</summary>

<br />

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

```bash
vcli tools json '{"name":"vork"}' --json
vcli tools base64 encode "hello"
vcli tools uuid
```

</details>

<details>
<summary>本地开发与常用脚本</summary>

<br />

| 命令 | 说明 |
| --- | --- |
| `pnpm build` | 编译 TypeScript 到 `dist/` |
| `pnpm typecheck` | 运行 `tsc --noEmit` 类型检查 |
| `pnpm start` | 构建并执行 `dist/src/index.js` |
| `pnpm test` | 构建并运行 Node 内置测试套件 |
| `pnpm migrate:legacy` | 执行旧版 `scli` 配置迁移脚本 |

</details>

## 关联项目

- `vork-core`
