# vork-cli (`@vorkkit/cli`)

[简体中文](./README.md) | English

A personal developer CLI built with TypeScript and Commander. Exposes a single executable `vcli` combining DeepSeek AI Q&A/chat, layered config management, environment diagnostics, shell completions, and pure developer utilities powered by `@vorkkit/core`.

- **Package / Binary**: `@vorkkit/cli` / `vcli`
- **Repository**: <https://github.com/skyiimaple/vork-cli>
- **Requirements**: Node.js `>= 22` / pnpm `10.33.3`

## Architecture

![vork-cli architecture](./docs/architecture.svg)

## Installation

Global install:

```bash
pnpm install -g @vorkkit/cli
```

Build and link from source:

```bash
pnpm install
pnpm build
pnpm link --global
```

## Quick Start

```bash
vcli --help
vcli ai config
vcli ai ask "Explain TypeScript generics"
vcli ai chat --model deepseek-v4-pro
vcli config list --show-origin
vcli doctor --fix
vcli completion install
```

## Command Reference

| Command | Common Options / Subcommands | Description |
| --- | --- | --- |
| `vcli ai config` | Interactive prompt | Configure DeepSeek API key and default model |
| `vcli ai ask "<prompt>"` | `--model`, `--raw` | Single-turn Q&A (Markdown rendering by default, `--raw` for raw streaming) |
| `vcli ai chat` | `--model`, `--system`, `--raw` | Interactive multi-turn chat (`/model`, `/exit`, `/quit`) |
| `vcli config` | `list [--show-origin]`, `get`, `set`, `unset`, `path` (`--global` / `--local`) | Manage layered config (local inside Git repos, global outside) |
| `vcli doctor` | `--fix` | Run environment diagnostics and safe self-repairs |
| `vcli completion` | `zsh` / `bash` / `fish` / `install` / `uninstall` | Print, idempotently install, or remove shell completions |
| `vcli tools` | `json`, `base64`, `hash`, `timestamp`, `uuid` (`--json`) | Run `@vorkkit/core` utilities; `--json` prints structured `Result` JSON |
| `vcli create <name>` | — | Scaffold a new project |
| `vcli git status` | — | Show Git status |

## Development Scripts

| Command | Description |
| --- | --- |
| `pnpm build` | Compile TypeScript into `dist/` |
| `pnpm typecheck` | Run `tsc --noEmit` |
| `pnpm start` | Build and execute `dist/src/index.js` |
| `pnpm test` | Build and run Node test runner (`node --test`) |
| `pnpm migrate:legacy` | Run legacy `scli` config migration script |
