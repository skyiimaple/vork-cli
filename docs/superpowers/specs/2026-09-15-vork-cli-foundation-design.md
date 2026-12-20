# vork-cli 基础层设计

日期：2026-09-15

## 目标

将项目从 `shrimp-cli` 彻底更名为 `vork-cli`，将唯一的终端命令改为 `vcli`，并为现有及后续命令建立统一的配置、环境诊断和 Shell 自动补全基础层。

本次完成后：

- GitHub 仓库名为 `skyiimaple/vork-cli`。
- 本地仓库目录为 `/Users/maple/code/repo/vork-cli`。
- npm 包名为 `vork-cli`，只发布 `vcli` 可执行命令。
- README、帮助文本、错误提示、测试与内部路径都使用新名称。
- 不保留 `shrimp-cli`、`scli` 命令或旧路径的运行时兼容。
- 现有 AI、create、git、hello 功能通过 `vcli` 使用。
- 新增 `vcli config`、`vcli doctor`、`vcli completion`。

## 非目标

- 不安装 Node、Git、包管理器或其他第三方软件。
- 不自动修改 Git remote 指向之外的 Git 配置。
- 不新增 DeepSeek 以外的 AI Provider。
- 不实现通用插件系统、远程配置同步或交互式 TUI。
- 不为 `scli` 提供别名、跳转脚本或弃用期。

## 总体架构

采用“共享核心服务 + 独立命令模块”。命令层负责 Commander 参数、展示和退出码；核心层负责可复用、可测试且不依赖终端输出的业务逻辑。

目标结构：

```text
src/
  commands/
    config/
    doctor/
    completion/
    ai/
    create/
    git/
    hello/
  config/
    schema.ts
    paths.ts
    store.ts
  services/
    ai.ts
    doctor.ts
    completion.ts
  utils/
    git.ts
    shell.ts
```

`config/schema.ts` 定义合法键、类型、默认值和敏感性；`paths.ts` 只计算路径；`store.ts` 负责读取、合并、校验和原子写入。`doctor.ts` 返回结构化检查结果，`completion.ts` 从实际 Commander 命令树生成脚本并管理安装文件。这样命令模块可以独立变化，不会重复配置或命令元数据。

## 统一配置

### 配置来源与优先级

配置按以下顺序合并，后者覆盖前者：

```text
内置默认值 → 全局配置 → 项目配置 → 环境变量 → 当前命令行参数
```

- 全局配置：`~/.config/vcli/config.json`
- 项目配置：当前目录向上找到 Git 根目录后读取 `.vclirc.json`
- 环境变量继续支持 AI 凭据等运行时覆盖。
- 命令行参数只影响当前执行，不写入配置。

首版合法配置键为：

- `ai.apiKey`：字符串，敏感，仅允许全局配置或环境变量。
- `ai.model`：字符串，默认 `deepseek-v4-flash`。
- `ai.baseURL`：合法 HTTP(S) URL，默认 `https://api.deepseek.com`。
- `editor`：字符串。
- `packageManager`：`npm`、`pnpm`、`yarn`、`bun` 之一。

配置包含整数版本字段 `version`，首版固定为 `1`。未知键会被拒绝，并在可计算出近似项时给出合法键建议；类型错误明确指出键、实际类型和期望类型。

全局配置示例：

```json
{
  "version": 1,
  "ai": {
    "apiKey": "sk-...",
    "model": "deepseek-v4-flash",
    "baseURL": "https://api.deepseek.com"
  },
  "editor": "cursor",
  "packageManager": "npm"
}
```

项目配置示例：

```json
{
  "version": 1,
  "ai": {
    "model": "deepseek-v4-pro"
  },
  "packageManager": "pnpm"
}
```

### 配置命令

```text
vcli config list
vcli config list --show-origin
vcli config get ai.model
vcli config set ai.model deepseek-v4-pro
vcli config set ai.model deepseek-v4-pro --global
vcli config set ai.model deepseek-v4-pro --local
vcli config unset ai.model
vcli config path
```

作用域规则：

- 在 Git 仓库内，`set` 与 `unset` 默认操作项目配置。
- 在 Git 仓库外，默认操作全局配置。
- `--global` 强制操作全局配置。
- `--local` 强制操作项目配置；不在 Git 仓库内时直接报错。
- `--global` 与 `--local` 互斥。
- `list --show-origin` 为每个最终值显示来源，但敏感值始终遮罩。
- `path` 显示全局路径；处于 Git 仓库时同时显示项目路径及其是否存在。
- `vcli ai config` 继续作为面向 AI 用户的便捷入口，读写统一配置中的 `ai.apiKey` 与 `ai.model`，密钥只显示遮罩值。
- 对 `ai.apiKey` 执行 `set` 或 `unset` 时必须使用全局作用域；在仓库内未指定 `--global` 时给出纠正命令，不尝试写入项目配置。

### 安全与可靠性

- 全局配置目录权限为 `0700`，配置文件权限为 `0600`。
- 项目配置禁止 `ai.apiKey`，读取和写入时都校验，防止密钥被提交到 Git。
- 写入采用同目录临时文件、落盘、设置权限、原子 rename 的流程；失败时保留原文件并清理本次临时文件。
- JSON 解析错误包含文件路径及可获得的行列信息，不覆盖损坏文件。
- 所有日志、错误、doctor 输出及 `--show-origin` 都不得打印完整 API Key。

## AI 集成调整

现有 `vcli ai ask`、`vcli ai chat`、`--model`、`--system`、`--raw` 行为保持不变，仅改用统一配置服务。模型解析遵循统一优先级；`DEEPSEEK_API_KEY` 和现有 Base URL 环境变量覆盖文件配置。缺少密钥时，错误信息必须给出两种明确配置方式：

```text
vcli ai config
export DEEPSEEK_API_KEY="你的 API Key"
```

终端默认继续渲染 Markdown，`--raw` 保留原始流输出。模型名不使用硬编码枚举限制，以便 DeepSeek 增加模型后用户可直接切换；doctor 负责验证服务端是否识别所选模型。

## `vcli doctor`

### 检查项

doctor 按类别执行并输出通过、警告或失败：

- Runtime：Node.js 版本至少为 22；`vcli` 可执行入口存在且指向当前构建。
- Configuration：全局配置格式与权限；项目配置格式；合并结果；项目配置无敏感键。
- Development：Git 可用；当前仓库 remote 状态；npm、pnpm、yarn、bun 的可用情况。
- AI：API Key 是否存在；模型是否配置；调用 DeepSeek `GET /models` 验证认证及当前模型。
- Shell：识别当前 Shell；检查相应 completion 是否安装且内容有效。

DeepSeek 检查使用短超时和认证请求，不发起模型生成，因此不产生生成调用费用。网络不可达、超时或未配置密钥属于警告；认证失败、配置损坏、运行时版本不足或可执行入口错误属于失败。所有检查完成后汇总，避免首个问题阻断其余诊断。

退出码：没有失败项时为 `0`，存在任一失败项时为 `1`；警告本身不使退出码失败。

### `vcli doctor --fix`

自动修复严格限定为安全、可逆或可重建的项目自有状态：

- 修正 vcli 全局配置目录和文件权限。
- 清理 vcli 自己遗留的配置临时文件。
- 安装或修复当前 Shell 的 completion。

它不会安装第三方软件、修改 Git remote、删除用户业务文件、生成 API Key、替换模型或改变其他业务配置。每次修复先说明目标，完成后重新运行相关检查并报告结果。

## `vcli completion`

支持 zsh、bash 和 fish：

```text
vcli completion zsh
vcli completion bash
vcli completion fish
vcli completion install
vcli completion uninstall
```

- 指定 Shell 的命令将补全脚本写到标准输出，便于用户自行重定向或调试。
- `install` 从环境和当前进程识别 Shell；无法可靠识别时要求用户显式指定 `--shell zsh|bash|fish`。
- 生成文件放在 `~/.config/vcli/completions/vcli.zsh`、`vcli.bash` 或 `vcli.fish`。
- 补全数据从实际 Commander 命令树生成，不维护一份容易过期的独立命令清单。
- zsh/bash 安装只在对应 rc 文件中维护一个带标记的 source 区块；fish 使用等价的受管加载文件。重复安装是幂等的。
- `uninstall` 只移除 vcli 管理的区块和生成文件，不触碰区块外的用户配置。

zsh/bash 受管区块形态如下，实际路径按用户目录生成：

```sh
# >>> vcli completion >>>
source "/Users/maple/.config/vcli/completions/vcli.zsh"
# <<< vcli completion <<<
```

## 更名与一次性迁移

更名不保留兼容入口，但部署过程中需要安全搬迁现有用户数据：

1. 先在代码中完成包名、命令名、帮助、文档、测试、配置路径与内部引用的切换。
2. 将旧的 `~/.config/scli/config.json` 从扁平结构 `{ apiKey, model }` 转换为 `~/.config/vcli/config.json` 的版本化嵌套结构，并保留已有值。若新配置已存在，新配置值优先，旧配置只补充缺失字段；若任一文件无法解析则不写入、不删除，并报告需要人工处理的路径。
3. 验证新文件可解析、内容等价、目录为 `0700`、文件为 `0600` 后，删除旧配置文件和空的旧配置目录。迁移失败则保留旧文件并中止清理。
4. 构建、测试并验证 `vcli --help` 与关键命令。
5. 将 GitHub 仓库重命名为 `skyiimaple/vork-cli`，同步更新 remote。
6. 将本地目录改为 `/Users/maple/code/repo/vork-cli`，重建全局 `vcli` 可执行链接。
7. 删除全局 `scli` 可执行链接和 `/Users/maple/code/repo/scli` 历史兼容符号链接。

第 2、3、5、6、7 步属于一次性发布操作，不成为应用启动时的兼容逻辑。最终代码只认识 `vcli` 与 `~/.config/vcli`。

## 错误处理与输出约定

- 用户可修复的错误使用中文说明“发生了什么、检查哪里、下一条可执行命令”。
- 命令输出保持适合终端阅读；脚本内容只写标准输出，诊断信息写标准错误，确保 completion 可安全重定向。
- 文件路径使用解析后的绝对路径，避免用户无法确认实际读写位置。
- doctor 的单项异常转为结构化失败结果；未预期的内部异常由命令顶层捕获并返回非零退出码。
- 网络检查设置明确超时，区分超时、DNS/连接错误、401/403 认证失败和模型不存在。

## 测试策略

采用测试驱动实现。所有涉及 HOME、Git 仓库、Shell rc 与配置文件的测试使用临时目录，不修改真实用户环境。

单元测试覆盖：

- 配置 schema、默认值、五层优先级与来源追踪。
- 未知键建议、类型校验、敏感键本地拒绝。
- Git 根目录发现、仓库内外默认作用域及显式作用域冲突。
- 原子写入成功和失败行为、目录/文件权限及临时文件清理。
- 旧配置到新配置的数据转换与失败保留策略。
- doctor 各检查项、网络响应分类、汇总与退出码。
- `--fix` 允许范围、修复后复检，以及禁止的副作用。
- zsh、bash、fish 脚本生成；安装幂等性；卸载只删除受管内容。

集成与回归测试覆盖：

- `vcli --help` 只展示新命令名及新增基础命令。
- package `bin` 只包含 `vcli`。
- `vcli config` 的主要读写流程和敏感值遮罩。
- 缺少 API Key 时的配置步骤提示。
- AI ask/chat 的模型优先级、Markdown 默认渲染和 `--raw`。
- 现有 create、git、hello 命令改名后仍可调用。
- 除一次性迁移实现、迁移测试和本设计记录外，源码、构建产物、README 和 package metadata 中不存在作为产品标识、配置目标或可执行入口的 `scli`/`shrimp-cli` 残留。

发布前验证包括完整测试、TypeScript 构建、生成包内容检查、三种 completion 快照/语法检查，以及在隔离 HOME 下演练配置迁移、安装和卸载。真实目录、GitHub 仓库与全局链接只在上述验证通过后变更。

## 完成标准

- 用户可用 `vcli` 调用所有原有命令及三个新基础命令。
- 项目、仓库、包与文档统一称为 `vork-cli`，不存在 `scli` 兼容入口。
- 配置按规定优先级合并，敏感信息不会进入项目配置或终端明文输出。
- doctor 能给出完整诊断、可靠退出码和受限自动修复。
- 三种 Shell 补全可生成、幂等安装并安全卸载。
- 旧 AI 配置只迁移一次且不会因失败丢失。
- 全部自动化测试和构建通过，真实环境迁移后的关键命令通过冒烟验证。
