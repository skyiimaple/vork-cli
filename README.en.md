<div align="center">

# vork-cli

Personal developer CLI · `@vorkkit/cli` (`vcli`)

[Quick Start](#quick-start) · [Commands](#commands--development) · [Repository](https://github.com/skyiimaple/vork-cli) · [简体中文](./README.md) | **English**

<br />

<img alt="vork-cli architecture" src="./docs/architecture.svg" width="100%" />

<sub>Built with TypeScript & Commander · DeepSeek AI Q&A/chat, layered config, doctor, and @vorkkit/core tools</sub>

</div>

<br />

## Highlights

- **DeepSeek AI Q&A & Chat**: Single-turn Q&A (`vcli ai ask`) and interactive multi-turn chat (`vcli ai chat`) with terminal Markdown rendering or `--raw` streaming.
- **Layered Config & Diagnostics**: `vcli config` separates local project and global settings; `vcli doctor --fix` checks and safely repairs config permissions, temp files, and completions.
- **Built-in Pure Utilities**: `vcli tools` wraps `@vorkkit/core` for JSON, Base64, Hash, Timestamp, and UUID operations with structured `--json` output.
- **Shell Completions & Scaffolding**: Idempotent completion install/uninstall for `zsh`, `bash`, and `fish`, plus `vcli create` and `vcli git status`.

## Quick Start

```bash
pnpm install -g @vorkkit/cli
```

```bash
vcli --help
vcli ai config
vcli ai ask "Explain TypeScript generics"
vcli ai chat --model deepseek-v4-pro
vcli config list --show-origin
vcli doctor --fix
vcli completion install
```

> Requirements: Node.js `>= 22` / pnpm `10.33.3`. To link from source: `pnpm install && pnpm build && pnpm link --global`.

## Commands & Development

<details>
<summary>View full command reference</summary>

<br />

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

</details>

<details>
<summary>Development scripts</summary>

<br />

| Command | Description |
| --- | --- |
| `pnpm build` | Compile TypeScript into `dist/` |
| `pnpm typecheck` | Run `tsc --noEmit` |
| `pnpm start` | Build and execute `dist/src/index.js` |
| `pnpm test` | Build and run Node test runner (`node --test`) |
| `pnpm migrate:legacy` | Run legacy `scli` config migration script |

</details>

## Related Projects

- `vork-core`
