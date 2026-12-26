# vork-cli (`@vorkkit/cli`)

一个使用 TypeScript 和 Commander 创建的个人 CLI 工具。唯一可执行命令为 `vcli`。

![vork-cli 架构图](./docs/architecture.svg)

需要 Node.js 22 或更高版本。

## 安装

```bash
pnpm install
pnpm build
pnpm link --global
```

全局安装（发布后）：

```bash
pnpm install -g @vorkkit/cli
```

## 快速开始

```bash
vcli --help
vcli ai config
vcli ai ask "解释 TypeScript 泛型"
vcli ai chat --model deepseek-v4-pro
vcli config list --show-origin
vcli config set ai.model deepseek-v4-pro --global
vcli doctor
vcli doctor --fix
vcli completion install
```

## 统一配置

配置按以下优先级合并（后者覆盖前者）：

```text
内置默认值 → 全局配置 → 项目配置 → 环境变量 → 当前命令行参数
```

- 全局配置：`~/.config/vcli/config.json`（目录 `0700`，文件 `0600`）
- 项目配置：Git 根目录下的 `.vclirc.json`
- `ai.apiKey` 只能写在全局配置或环境变量中，禁止写入项目配置

常用命令：

```bash
vcli config list
vcli config list --show-origin
vcli config get ai.model
vcli config set ai.model deepseek-v4-pro --global
vcli config unset ai.model --global
vcli config path
```

在 Git 仓库内，`set` / `unset` 默认写项目配置；仓库外默认写全局配置。可用 `--global` / `--local` 强制指定。

### 环境变量

```bash
export DEEPSEEK_API_KEY="你的 API Key"
export DEEPSEEK_MODEL="deepseek-v4-flash"
export DEEPSEEK_BASE_URL="https://api.deepseek.com"
```

模型优先级：命令行 `--model` > `DEEPSEEK_MODEL` > 配置文件 > `deepseek-v4-flash`。

API Key 优先级：`DEEPSEEK_API_KEY` > 全局配置文件。

### 从旧扁平配置迁移

若仍有旧版扁平配置 `{ apiKey, model }`，可执行一次性迁移（不会在日常运行时自动执行）：

```bash
pnpm migrate:legacy
```

迁移会保留已有密钥与值，先备份，校验新文件可读且权限为 `0600`；失败时不覆盖或删除原文件。命令输出只打印路径，不打印密钥。

## DeepSeek AI

推荐通过交互命令配置 API Key 和默认模型：

```bash
vcli ai config
```

单次问答：

```bash
vcli ai ask "解释一下 JavaScript Event Loop"
vcli ai ask "解决这个算法问题" --model deepseek-v4-pro
```

回答默认渲染为适合终端阅读的 Markdown。保留原始 Markdown 并实时流式输出：

```bash
vcli ai ask "介绍 DeepSeek" --raw
```

连续对话：

```bash
vcli ai chat
vcli ai chat --model deepseek-v4-pro --system "你是一名 TypeScript 专家"
vcli ai chat --raw
```

对话中可用：

```text
/model deepseek-v4-flash   切换到快速模型
/model deepseek-v4-pro     切换到更强模型
/exit 或 /quit              退出
```

## 环境诊断

```bash
vcli doctor
vcli doctor --fix
```

`--fix` 只会修复 vcli 自身配置权限、临时文件和当前 Shell 的补全安装，不会安装第三方软件或修改 Git remote。

## Shell 自动补全

支持 zsh、bash、fish：

```bash
vcli completion zsh
vcli completion bash
vcli completion fish
vcli completion install
vcli completion uninstall
```

- 指定 Shell 的命令将补全脚本写到标准输出。
- `install` 会从环境识别 Shell；无法识别时请使用 `--shell zsh|bash|fish`。
- 安装幂等；`uninstall` 只移除 vcli 管理的区块和生成文件，不改动用户其他 shell 配置。

## 其他命令

```bash
vcli create my-app
vcli git status
vcli hello World
```

## 共享工具

先安装 `@vorkkit/core`，再在本仓库执行 `pnpm build`。

```sh
pnpm exec node dist/src/index.js tools json '{"name":"vork"}' --json
node dist/src/index.js tools base64 '你好'
node dist/src/index.js tools hash hello --algorithm SHA-256 --json
node dist/src/index.js tools timestamp 0 --unit milliseconds --json
node dist/src/index.js tools uuid --count 2 --json
```

`tools` 默认输出可读结果；`--json` 输出公共核心 `Result`（`{ok:true,value:...}` 或 `{ok:false,error:{code,message}}`），不包含 HTTP 状态或响应包装。核心校验失败退出码为 1；Commander 参数错误同样非零退出。原有命令与配置路径继续保留。
