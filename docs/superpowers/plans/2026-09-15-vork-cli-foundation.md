# vork-cli Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rename the project to `vork-cli` with the sole executable `vcli`, and add unified configuration, diagnostics, shell completion, and a safe one-time migration from the existing `scli` installation.

**Architecture:** Commander commands remain independent registration modules, while a program factory exposes the real command tree to both the executable and completion generator. Focused config, doctor, and completion services contain pure or dependency-injected logic; command modules handle parsing, presentation, and exit codes only. User filesystem and network behavior is tested against temporary directories and injected adapters before any real installation migration occurs.

**Tech Stack:** TypeScript 5.9, Node.js 22+, Commander 14, Node test runner, Vercel AI SDK 7, `@ai-sdk/deepseek`, npm.

**Spec:** `docs/superpowers/specs/2026-09-15-vork-cli-foundation-design.md`

## Global Constraints

- The project, GitHub repository, npm package, documentation, and help text use `vork-cli`; the only executable is `vcli`.
- No `scli` executable alias or runtime fallback to `~/.config/scli` remains after migration.
- Config precedence is built-in defaults → global config → project config → environment → CLI arguments.
- Global config is `~/.config/vcli/config.json`; project config is `.vclirc.json` at the Git root.
- `ai.apiKey` is permitted only in global config or `DEEPSEEK_API_KEY`, and must never be printed in full.
- Global config directories use mode `0700`; global config files use mode `0600`; writes are atomic.
- `doctor --fix` may only repair vcli-owned permissions, stale temp files, and completion installation.
- Completion supports zsh, bash, and fish and is generated from the live Commander command tree.
- Tests must isolate HOME/config/Git/Shell state in temporary directories and must not mutate the user's real environment.
- Existing AI Markdown rendering, `--raw`, chat history, model switching, create, git, and hello behavior must remain available through `vcli`.

---

## File Map

- `src/program.ts`: create and asynchronously populate the Commander tree without parsing argv.
- `src/index.ts`: executable entry point; load the program and parse argv with a single top-level error boundary.
- `src/config/schema.ts`: config types, defaults, legal-key metadata, validation, dotted-key access, masking, and env overlay.
- `src/config/paths.ts`: XDG/global paths and Git-root/project-path discovery.
- `src/config/store.ts`: parse, merge with origins, scope selection, atomic writes, permissions, and old-config migration.
- `src/commands/config/index.ts`: `vcli config` command family and terminal formatting.
- `src/services/ai.ts`: AI conversation/streaming plus unified config consumption; no direct config-file implementation.
- `src/commands/ai/index.ts`: AI CLI wiring and interactive config prompt using the shared store.
- `src/services/doctor.ts`: dependency-injected checks, severity aggregation, DeepSeek `/models` probe, and restricted fixes.
- `src/commands/doctor/index.ts`: doctor output, `--fix`, and exit-code behavior.
- `src/services/completion.ts`: scripts generated from a `Command`, shell detection, managed-block install/uninstall.
- `src/commands/completion/index.ts`: completion print/install/uninstall command wiring.
- `src/scripts/migrate-scli.ts`: explicit one-time old-config conversion; not imported by runtime startup.
- `test/config-schema.test.ts`, `test/config-store.test.ts`, `test/config-command.test.ts`: configuration tests.
- `test/doctor.test.ts`, `test/doctor-command.test.ts`: diagnostics and fix-boundary tests.
- `test/completion.test.ts`, `test/completion-command.test.ts`: generation and managed-install tests.
- `test/migration.test.ts`: old-to-new config migration tests.
- `test/ai.test.ts`, `test/cli.test.ts`: updated AI and CLI regressions.
- `package.json`, `package-lock.json`, `README.md`: package identity, scripts, and user documentation.

### Task 1: Program Factory and Product Identity

**Files:**

- Create: `src/program.ts`
- Modify: `src/index.ts`
- Modify: `package.json`
- Modify: `package-lock.json`
- Modify: `test/cli.test.ts`

**Interfaces:**

- Produces: `createProgram(): Promise<Command>` in `src/program.ts`.
- Produces: package `bin` exactly `{ "vcli": "dist/src/index.js" }`.
- Consumes: existing `CommandModule.register(program: Command): void` modules.

- [ ] **Step 1: Change the CLI regression tests to require the new identity and reusable tree**

Add imports and assertions equivalent to:

```ts
import packageJson from '../package.json' with { type: 'json' }
import { createProgram } from '../src/program.js'

test('包只公开 vcli 可执行命令', () => {
  assert.deepEqual(packageJson.bin, { vcli: 'dist/src/index.js' })
  assert.equal(packageJson.name, 'vork-cli')
})

test('程序树使用 vcli 且保留现有命令', async () => {
  const program = await createProgram()
  assert.equal(program.name(), 'vcli')
  assert.deepEqual(program.commands.map((command) => command.name()).sort(), [
    'ai',
    'create',
    'git',
    'hello',
  ])
})
```

Update the process-level help assertion from `Usage: scli` to `Usage: vcli` and change test temp prefixes to `vcli-`.

- [ ] **Step 2: Run the focused tests and verify the old identity fails**

Run: `npm run build && node --test dist/test/cli.test.js`

Expected: FAIL because `src/program.ts` does not exist and package metadata still exposes `shrimp-cli`/`scli`.

- [ ] **Step 3: Extract the Commander factory and make the entry point parse it**

Create `src/program.ts` with the existing dynamic loading logic and this public shape:

```ts
export async function createProgram(): Promise<Command> {
  const program = new Command()
    .name('vcli')
    .description(packageJson.description)
    .version(packageJson.version)
  await loadCommands(program)
  return program
}
```

Reduce `src/index.ts` to the shebang, import, and guarded parse:

```ts
#!/usr/bin/env node
import { createProgram } from './program.js'

try {
  const program = await createProgram()
  await program.parseAsync(process.argv)
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}
```

Set `package.json.name` to `vork-cli` and replace `bin` with only `vcli`; run `npm install --package-lock-only` to synchronize the lockfile.

- [ ] **Step 4: Run the focused tests**

Run: `npm run build && node --test dist/test/cli.test.js`

Expected: PASS; help starts with `Usage: vcli` and all four existing commands are registered.

- [ ] **Step 5: Commit the identity seam**

```bash
git add src/program.ts src/index.ts package.json package-lock.json test/cli.test.ts
git commit -m "refactor: expose vcli command tree"
```

### Task 2: Config Schema and Environment Overlay

**Files:**

- Create: `src/config/schema.ts`
- Create: `test/config-schema.test.ts`

**Interfaces:**

- Produces: `VcliConfig`, `ResolvedConfig`, `ConfigKey`, `ConfigOrigin`, `DEFAULT_CONFIG`.
- Produces: `validateConfig(input, source): VcliConfig`, `getConfigValue`, `setConfigValue`, `unsetConfigValue`, `maskConfig`, `environmentOverlay`.
- Consumes: no filesystem state.

- [ ] **Step 1: Write schema tests for defaults, valid values, strict keys, types, sensitive keys, masking, and env mapping**

Cover these concrete expectations:

```ts
assert.equal(DEFAULT_CONFIG.ai.model, 'deepseek-v4-flash')
assert.equal(DEFAULT_CONFIG.ai.baseURL, 'https://api.deepseek.com')
assert.deepEqual(validateConfig({ version: 1, packageManager: 'pnpm' }, 'project'), {
  version: 1,
  packageManager: 'pnpm',
})
assert.throws(() => validateConfig({ version: 1, ai: { apiKey: 'secret' } }, 'project'), /--global/)
assert.throws(
  () => validateConfig({ version: 1, packageManger: 'npm' }, 'global'),
  /packageManager/,
)
assert.throws(
  () => validateConfig({ version: 1, packageManager: 'pip' }, 'global'),
  /npm.*pnpm.*yarn.*bun/,
)
assert.equal(maskConfig({ version: 1, ai: { apiKey: 'secret-value' } }).ai?.apiKey, 'se***ue')
assert.deepEqual(
  environmentOverlay({
    DEEPSEEK_API_KEY: 'env-key',
    DEEPSEEK_MODEL: 'env-model',
    DEEPSEEK_BASE_URL: 'https://example.test',
  }),
  { ai: { apiKey: 'env-key', model: 'env-model', baseURL: 'https://example.test' } },
)
```

Also test dotted get/set/unset for all five public keys without mutating the input object.

- [ ] **Step 2: Run the schema test and verify it fails**

Run: `npm run build && node --test dist/test/config-schema.test.js`

Expected: FAIL because `src/config/schema.ts` is missing.

- [ ] **Step 3: Implement the strict schema with a legal-key registry**

Define the central types and registry:

```ts
export type ConfigKey = 'ai.apiKey' | 'ai.model' | 'ai.baseURL' | 'editor' | 'packageManager'
export type ConfigOrigin = 'default' | 'global' | 'project' | 'environment' | 'cli'
export interface VcliConfig {
  version: 1
  ai?: { apiKey?: string; model?: string; baseURL?: string }
  editor?: string
  packageManager?: 'npm' | 'pnpm' | 'yarn' | 'bun'
}
export interface ResolvedConfig {
  value: VcliConfig
  origins: Partial<Record<ConfigKey, ConfigOrigin>>
}
```

Use one metadata object keyed by `ConfigKey` for parsing, sensitivity, and suggestions. Validate `version === 1`, plain-object shapes, non-empty strings, package-manager union, and HTTP(S) URLs. Implement nearest-key suggestions with a small deterministic edit-distance helper. Clone before dotted-key mutation and remove an empty `ai` object after unset.

- [ ] **Step 4: Run the schema tests**

Run: `npm run build && node --test dist/test/config-schema.test.js`

Expected: PASS.

- [ ] **Step 5: Commit the schema**

```bash
git add src/config/schema.ts test/config-schema.test.ts
git commit -m "feat(config): define unified config schema"
```

### Task 3: Config Paths, Merge, Scope, and Atomic Store

**Files:**

- Create: `src/config/paths.ts`
- Create: `src/config/store.ts`
- Create: `test/config-store.test.ts`

**Interfaces:**

- Produces: `ConfigContext`, `ConfigScope`, `ConfigPaths`, `findGitRoot`, `getConfigPaths`.
- Produces: `loadConfig`, `writeConfig`, `resolveWriteScope`, `updateConfig`.
- Consumes: Task 2 schema exports.

- [ ] **Step 1: Write path/store tests in temporary directories**

Test these public calls and outcomes:

```ts
const paths = getConfigPaths({ cwd: nestedRepoPath, env: { XDG_CONFIG_HOME: xdgRoot } })
assert.equal(paths.global, path.join(xdgRoot, 'vcli', 'config.json'))
assert.equal(paths.project, path.join(repoRoot, '.vclirc.json'))

const resolved = loadConfig({ cwd: nestedRepoPath, env, cli: { ai: { model: 'cli-model' } } })
assert.equal(resolved.value.ai?.model, 'cli-model')
assert.equal(resolved.origins['ai.model'], 'cli')

assert.equal(resolveWriteScope({ cwd: repoRoot }, {}), 'local')
assert.equal(resolveWriteScope({ cwd: outsideRepo }, {}), 'global')
assert.throws(() => resolveWriteScope({ cwd: outsideRepo }, { local: true }), /Git/)
assert.throws(() => resolveWriteScope({ cwd: repoRoot }, { local: true, global: true }), /不能同时/)
```

Create global/project files to assert every precedence layer. Test malformed JSON includes the absolute file path and parse position when Node provides it. Test global writes yield directory `0700`, file `0600`, end with a newline, preserve the original after an injected rename failure, and leave no `.vcli-tmp-` file. Test local `ai.apiKey` writes are rejected and `updateConfig('ai.apiKey', ..., 'global')` succeeds.

- [ ] **Step 2: Run the store test and verify it fails**

Run: `npm run build && node --test dist/test/config-store.test.js`

Expected: FAIL because path/store modules are missing.

- [ ] **Step 3: Implement path discovery and dependency-injected file operations**

Use these interfaces:

```ts
export interface ConfigContext {
  cwd?: string
  env?: Record<string, string | undefined>
  cli?: Partial<VcliConfig>
}
export type ConfigScope = 'global' | 'local'
export interface ConfigPaths {
  global: string
  project?: string
  gitRoot?: string
}

export function findGitRoot(cwd = process.cwd()): string | undefined
export function getConfigPaths(context?: ConfigContext): ConfigPaths
export function loadConfig(context?: ConfigContext): ResolvedConfig
export function resolveWriteScope(
  context: ConfigContext,
  flags: { global?: boolean; local?: boolean },
): ConfigScope
export function updateConfig(
  key: ConfigKey,
  value: string | undefined,
  scope: ConfigScope,
  context?: ConfigContext,
): void
```

Walk parent directories for `.git` as a file or directory. Parse each present file before merging. Track origins per leaf key while applying defaults, global, project, environment, then CLI. For writes, create a sibling `.vcli-tmp-${process.pid}-${randomUUID()}`, write and sync it, chmod it, rename it, and remove only that known temp path on failure. Ensure the global parent mode and file mode after both create and overwrite.

- [ ] **Step 4: Run schema and store tests**

Run: `npm run build && node --test dist/test/config-schema.test.js dist/test/config-store.test.js`

Expected: PASS.

- [ ] **Step 5: Commit the store**

```bash
git add src/config/paths.ts src/config/store.ts test/config-store.test.ts
git commit -m "feat(config): add layered atomic config store"
```

### Task 4: Config Command Family

**Files:**

- Create: `src/commands/config/index.ts`
- Create: `test/config-command.test.ts`
- Modify: `test/cli.test.ts`

**Interfaces:**

- Consumes: `loadConfig`, `getConfigPaths`, `resolveWriteScope`, `updateConfig`, `ConfigKey`, `maskConfig`.
- Produces: Commander subcommands `config list|get|set|unset|path`.

- [ ] **Step 1: Add process-level command tests**

Run the built CLI with isolated `cwd` and `XDG_CONFIG_HOME` and verify:

```ts
assert.match(runCli(['config', '--help']).stdout, /list.*get.*set.*unset.*path/s)
assert.match(runCli(['config', 'get', 'ai.model']).stdout, /deepseek-v4-flash/)
assert.equal(runCli(['config', 'set', 'ai.model', 'project-model'], { cwd: repo }).status, 0)
assert.equal(
  JSON.parse(readFileSync(path.join(repo, '.vclirc.json'), 'utf8')).ai.model,
  'project-model',
)
assert.equal(runCli(['config', 'set', 'ai.apiKey', 'secret'], { cwd: repo }).status, 1)
assert.doesNotMatch(
  runCli(['config', 'list'], { env: { DEEPSEEK_API_KEY: 'secret' } }).stdout,
  /secret/,
)
assert.match(runCli(['config', 'list', '--show-origin']).stdout, /ai\.model.*default/)
```

Also assert `path`, explicit `--global`, explicit `--local` outside Git, unset, and mutually exclusive flags.

- [ ] **Step 2: Run command tests and verify they fail**

Run: `npm run build && node --test dist/test/config-command.test.js dist/test/cli.test.js`

Expected: FAIL because `config` is not registered.

- [ ] **Step 3: Implement command parsing and safe presentation**

Register the family with exact arguments:

```ts
config.command('list').option('--show-origin', '显示每项配置的来源')
config.command('get').argument('<key>', '配置键')
config
  .command('set')
  .argument('<key>', '配置键')
  .argument('<value>', '配置值')
  .option('--global', '写入全局配置')
  .option('--local', '写入项目配置')
config
  .command('unset')
  .argument('<key>', '配置键')
  .option('--global', '写入全局配置')
  .option('--local', '写入项目配置')
config.command('path')
```

Validate keys through the schema registry before reading or writing. Render every secret through `maskConfig`, including environment-sourced values. On errors, print the actionable Chinese error and set `process.exitCode = 1` without a stack trace.

- [ ] **Step 4: Run config and CLI tests**

Run: `npm run build && node --test dist/test/config-schema.test.js dist/test/config-store.test.js dist/test/config-command.test.js dist/test/cli.test.js`

Expected: PASS and top-level help includes `config`.

- [ ] **Step 5: Commit the config CLI**

```bash
git add src/commands/config/index.ts test/config-command.test.ts test/cli.test.ts
git commit -m "feat(config): add config commands"
```

### Task 5: AI Uses Unified Configuration

**Files:**

- Modify: `src/services/ai.ts`
- Modify: `src/commands/ai/index.ts`
- Modify: `test/ai.test.ts`
- Modify: `test/cli.test.ts`

**Interfaces:**

- Consumes: `loadConfig`, `updateConfig`, unified `VcliConfig`.
- Produces: `resolveAiSettings(options): { apiKey: string; model: string; baseURL: string }` and existing AI helpers.
- Removes: `AiConfig`, `getAiConfigPath`, `loadAiConfig`, `saveAiConfig` from `src/services/ai.ts`.

- [ ] **Step 1: Rewrite AI tests around resolved unified settings**

Replace file-specific AI tests with assertions such as:

```ts
assert.deepEqual(
  resolveAiSettings({
    config: {
      version: 1,
      ai: { apiKey: 'file-key', model: 'file-model', baseURL: 'https://file.test' },
    },
    env: { DEEPSEEK_API_KEY: 'env-key', DEEPSEEK_MODEL: 'env-model' },
    cliModel: 'cli-model',
  }),
  { apiKey: 'env-key', model: 'cli-model', baseURL: 'https://file.test' },
)

assert.throws(
  () => resolveAiSettings({ config: DEFAULT_CONFIG, env: {} }),
  (error) => {
    assert.match(String(error), /vcli ai config/)
    assert.match(String(error), /export DEEPSEEK_API_KEY=/)
    return true
  },
)
```

Keep the conversation, stream, chat command, Markdown, and raw-output regressions. Add a CLI test that `ai config` writes nested global config and never echoes the submitted key.

- [ ] **Step 2: Run AI tests and verify they fail against old config APIs**

Run: `npm run build && node --test dist/test/ai.test.js dist/test/cli.test.js`

Expected: FAIL because `resolveAiSettings` is absent and messages still say `scli`.

- [ ] **Step 3: Refactor AI resolution and interactive configuration**

Define:

```ts
export interface ResolveAiSettingsOptions {
  config?: VcliConfig
  env?: Environment
  cliModel?: string
}
export function resolveAiSettings(options?: ResolveAiSettingsOptions): {
  apiKey: string
  model: string
  baseURL: string
}
```

If `config` is omitted, call `loadConfig` with the provided environment and CLI model overlay. Create the DeepSeek provider from all three resolved fields. In `ai config`, load the masked/current global AI values for prompt defaults, then call `updateConfig` with global scope for `ai.apiKey` and `ai.model`. Change the missing-key instructions to `vcli ai config` plus the export command.

- [ ] **Step 4: Run all current tests**

Run: `npm test`

Expected: PASS; AI regressions remain green and no test writes to the real config directory.

- [ ] **Step 5: Commit the AI refactor**

```bash
git add src/services/ai.ts src/commands/ai/index.ts test/ai.test.ts test/cli.test.ts
git commit -m "refactor(ai): use unified vcli config"
```

### Task 6: Doctor Check Engine

**Files:**

- Create: `src/services/doctor.ts`
- Create: `test/doctor.test.ts`

**Interfaces:**

- Produces: `DoctorSeverity`, `DoctorResult`, `DoctorDependencies`, `runDoctor`, `doctorExitCode`, `fixDoctorIssues`.
- Consumes: config paths/store, completion service interface introduced as an optional injected fixer until Task 8.

- [ ] **Step 1: Write dependency-injected doctor tests**

Use these expected types:

```ts
export type DoctorSeverity = 'pass' | 'warning' | 'failure'
export interface DoctorResult {
  id: string
  category: 'runtime' | 'configuration' | 'development' | 'ai' | 'shell'
  severity: DoctorSeverity
  message: string
  fixable: boolean
}
```

Test Node 22 pass/21 failure, valid and malformed config, secure/insecure permissions, sensitive project key, Git/remote status, each package manager availability, supported/unknown shell, completion present/missing, API key missing warning, network timeout warning, DNS/connection warning, 401/403 failure, model absent failure, and model present pass. Assert `doctorExitCode` returns `0` for pass/warning only and `1` for any failure. Assert messages never contain the supplied API key.

- [ ] **Step 2: Run doctor tests and verify they fail**

Run: `npm run build && node --test dist/test/doctor.test.js`

Expected: FAIL because the doctor service is missing.

- [ ] **Step 3: Implement checks that collect rather than short-circuit**

Define injected dependencies for deterministic tests:

```ts
export interface DoctorDependencies {
  nodeVersion: string
  cwd: string
  env: Record<string, string | undefined>
  commandExists(name: string): boolean
  getOriginUrl(cwd: string): string | undefined
  fetch: typeof globalThis.fetch
  completionStatus(shell: string): Promise<DoctorResult>
}
export async function runDoctor(deps: DoctorDependencies): Promise<DoctorResult[]>
export function doctorExitCode(results: DoctorResult[]): 0 | 1
```

Probe `${baseURL}/models` using `Authorization: Bearer ${apiKey}` and `AbortSignal.timeout(5000)`. Parse `data[].id` and compare the configured model. Catch each check independently and append a categorized result. Missing optional package managers are pass/informational when at least one supported manager exists; no supported manager is a warning.

Implement `fixDoctorIssues(results, deps)` so it dispatches only IDs for config directory mode, config file mode, vcli temp cleanup, and completion repair. Reject any unknown fix ID rather than executing an inferred action, then re-run affected checks.

- [ ] **Step 4: Run doctor tests**

Run: `npm run build && node --test dist/test/doctor.test.js`

Expected: PASS.

- [ ] **Step 5: Commit the doctor engine**

```bash
git add src/services/doctor.ts test/doctor.test.ts
git commit -m "feat(doctor): add diagnostic check engine"
```

### Task 7: Doctor Command and Restricted Fix Flow

**Files:**

- Create: `src/commands/doctor/index.ts`
- Create: `test/doctor-command.test.ts`
- Modify: `test/cli.test.ts`

**Interfaces:**

- Consumes: `runDoctor`, `fixDoctorIssues`, `doctorExitCode`.
- Produces: `vcli doctor [--fix]`.

- [ ] **Step 1: Write command tests for output, exit code, redaction, and fixes**

Assert the command displays all five category headings, uses a zero exit status for warnings, uses status one for failures, and does not contain an injected API key. With `--fix`, assert output names each permitted target and a second check reflects the repaired state. Inject a temp HOME/XDG and mock DeepSeek endpoint through service dependencies or a local test seam; never contact the real API.

- [ ] **Step 2: Run command tests and verify they fail**

Run: `npm run build && node --test dist/test/doctor-command.test.js dist/test/cli.test.js`

Expected: FAIL because `doctor` is not registered.

- [ ] **Step 3: Implement the command wrapper**

Register:

```ts
program
  .command('doctor')
  .description('检查 vcli 运行环境和配置')
  .option('--fix', '修复 vcli 可安全修复的问题')
  .action(async ({ fix }: { fix?: boolean }) => {
    /* render structured results */
  })
```

Render `✓`, `!`, and `✗` with color when available but keep text usable without color. Run fixes only after the initial full report, print each attempted fix, re-check, and set `process.exitCode` from final results.

- [ ] **Step 4: Run doctor and CLI tests**

Run: `npm run build && node --test dist/test/doctor.test.js dist/test/doctor-command.test.js dist/test/cli.test.js`

Expected: PASS and top-level help includes `doctor`.

- [ ] **Step 5: Commit the doctor command**

```bash
git add src/commands/doctor/index.ts test/doctor-command.test.ts test/cli.test.ts
git commit -m "feat(doctor): add doctor command"
```

### Task 8: Completion Generation and Managed Installation

**Files:**

- Create: `src/services/completion.ts`
- Create: `test/completion.test.ts`

**Interfaces:**

- Produces: `SupportedShell`, `detectShell`, `generateCompletion`, `completionPaths`, `installCompletion`, `uninstallCompletion`, `completionStatus`.
- Consumes: a populated Commander `Command` tree from Task 1.

- [ ] **Step 1: Write generation and filesystem tests**

Build a small Commander tree containing nested commands, options, and arguments; for each shell assert generated output includes `vcli`, top-level names, nested AI names, and flags. Test:

```ts
assert.equal(detectShell({ SHELL: '/bin/zsh' }), 'zsh')
assert.equal(detectShell({ SHELL: '/usr/local/bin/fish' }), 'fish')
assert.equal(detectShell({ SHELL: '/bin/tcsh' }), undefined)
```

Against a temp HOME, assert install writes the expected `~/.config/vcli/completions/vcli.*` file and one managed block, a second install leaves byte-identical rc content, repair replaces a stale block, and uninstall removes only the managed block/file while preserving lines before and after it. Assert output script mode is readable and no unrelated file changes.

- [ ] **Step 2: Run completion tests and verify they fail**

Run: `npm run build && node --test dist/test/completion.test.js`

Expected: FAIL because the completion service is missing.

- [ ] **Step 3: Implement live-tree generation and managed blocks**

Define:

```ts
export type SupportedShell = 'zsh' | 'bash' | 'fish'
export function detectShell(env?: Record<string, string | undefined>): SupportedShell | undefined
export function generateCompletion(program: Command, shell: SupportedShell): string
export function installCompletion(options: {
  program: Command
  shell: SupportedShell
  home?: string
  configRoot?: string
}): { scriptPath: string; startupPath: string; changed: boolean }
export function uninstallCompletion(options: {
  shell: SupportedShell
  home?: string
  configRoot?: string
}): { changed: boolean }
```

Traverse `program.commands`, `command.options`, and nested commands to produce deterministic candidates. zsh uses `_arguments`/`_describe`, bash uses a `complete -F _vcli vcli` function, and fish uses `complete -c vcli` statements. Use exact markers `# >>> vcli completion >>>` and `# <<< vcli completion <<<`; replace at most the marked region and preserve all other bytes. Use `.zshrc`, `.bashrc`, and `~/.config/fish/conf.d/vcli.fish` as startup targets.

- [ ] **Step 4: Run completion tests**

Run: `npm run build && node --test dist/test/completion.test.js`

Expected: PASS for all three shells, idempotence, repair, and safe uninstall.

- [ ] **Step 5: Commit the completion service**

```bash
git add src/services/completion.ts test/completion.test.ts
git commit -m "feat(completion): generate and manage shell completion"
```

### Task 9: Completion Command and Doctor Integration

**Files:**

- Create: `src/commands/completion/index.ts`
- Create: `test/completion-command.test.ts`
- Modify: `src/services/doctor.ts`
- Modify: `test/doctor.test.ts`
- Modify: `test/cli.test.ts`

**Interfaces:**

- Consumes: the live root `program` passed to `CommandModule.register` and Task 8 completion APIs.
- Produces: `completion zsh|bash|fish`, `completion install`, `completion uninstall`.
- Completes: doctor completion check/fix adapters with the concrete service.

- [ ] **Step 1: Write process-level completion tests**

Assert each `vcli completion <shell>` returns only a valid script on stdout and no diagnostics; generated content includes `config`, `doctor`, and `completion`. Assert `install --shell zsh` and `uninstall --shell zsh` mutate only a temporary home. Assert install without detectable shell exits one with instructions containing `--shell zsh|bash|fish`. Add doctor tests proving missing completion is fixable and `--fix` installs it through the concrete adapter.

- [ ] **Step 2: Run focused tests and verify they fail**

Run: `npm run build && node --test dist/test/completion-command.test.js dist/test/doctor.test.js dist/test/cli.test.js`

Expected: FAIL because the command and concrete doctor integration are absent.

- [ ] **Step 3: Register completion without recursively duplicating the program tree**

The module's `register(program)` closure retains the populated root command and passes that same instance to `generateCompletion`. Register explicit shell subcommands plus:

```ts
completion
  .command('install')
  .option('--shell <shell>', '目标 Shell: zsh、bash 或 fish')
  .action((options) => installCompletion({ program, shell: resolveShell(options.shell) }))
completion
  .command('uninstall')
  .option('--shell <shell>', '目标 Shell: zsh、bash 或 fish')
  .action((options) => uninstallCompletion({ shell: resolveShell(options.shell) }))
```

Keep script stdout clean; send installation status and failures to stderr where script output might otherwise be redirected. Wire doctor to `completionStatus`, `installCompletion`, and `uninstallCompletion` types without importing the command module.

- [ ] **Step 4: Run completion, doctor, and CLI tests**

Run: `npm run build && node --test dist/test/completion.test.js dist/test/completion-command.test.js dist/test/doctor.test.js dist/test/doctor-command.test.js dist/test/cli.test.js`

Expected: PASS and top-level help contains all three foundation commands.

- [ ] **Step 5: Commit completion commands and integration**

```bash
git add src/commands/completion/index.ts src/services/doctor.ts test/completion-command.test.ts test/doctor.test.ts test/cli.test.ts
git commit -m "feat(completion): add completion commands"
```

### Task 10: Explicit One-Time Config Migration

**Files:**

- Create: `src/scripts/migrate-scli.ts`
- Create: `test/migration.test.ts`
- Modify: `package.json`
- Modify: `package-lock.json`

**Interfaces:**

- Produces: `migrateScliConfig(options): MigrationResult` and npm script `migrate:scli`.
- Consumes: Task 2 validation and Task 3 atomic store primitives.
- Runtime startup does not import this module.

- [ ] **Step 1: Write migration tests for every safety branch**

Use explicit temp paths and assert:

- Old `{ apiKey, model }` becomes `{ version: 1, ai: { apiKey, model } }` under the new path.
- Existing new values win and old values fill only missing fields.
- Successful output has parent `0700` and file `0600`, then the old file and empty old directory disappear.
- Invalid old JSON, invalid new JSON, write failure, validation failure, or verification mismatch leaves the old file untouched.
- A missing old file returns `{ status: 'not-found' }` without creating a new file.

Use this result union:

```ts
export type MigrationResult =
  | { status: 'migrated'; newPath: string }
  | { status: 'not-found' }
  | { status: 'failed'; message: string; oldPath: string }
```

- [ ] **Step 2: Run migration tests and verify they fail**

Run: `npm run build && node --test dist/test/migration.test.js`

Expected: FAIL because the explicit migration module is missing.

- [ ] **Step 3: Implement conversion, verification, and conditional cleanup**

Export `migrateScliConfig` with explicit `oldPath` and `newPath` overrides for tests. Parse both files before writing, validate the merged new structure, write atomically, reload and deep-compare the normalized value, verify modes, then unlink only the exact old file. Remove the old directory only with `rmdirSync`, which safely fails if it is not empty. The CLI wrapper prints paths but never values.

Add:

```json
"migrate:scli": "npm run build && node dist/src/scripts/migrate-scli.js"
```

- [ ] **Step 4: Run migration and config tests**

Run: `npm run build && node --test dist/test/migration.test.js dist/test/config-schema.test.js dist/test/config-store.test.js`

Expected: PASS.

- [ ] **Step 5: Commit the migration tool**

```bash
git add src/scripts/migrate-scli.ts test/migration.test.ts package.json package-lock.json
git commit -m "feat(config): add one-time scli migration"
```

### Task 11: Documentation, Naming Audit, and Full Regression

**Files:**

- Modify: `README.md`
- Modify: `test/cli.test.ts`
- Modify: any source/test file still using an old product identity outside the migration exception.

**Interfaces:**

- Consumes: every command delivered in Tasks 1–10.
- Produces: complete `vork-cli` installation/configuration/AI/doctor/completion documentation and naming audit.

- [ ] **Step 1: Add final CLI and naming audit tests**

Extend `test/cli.test.ts` to assert `vcli --help` lists `ai`, `create`, `git`, `hello`, `config`, `doctor`, and `completion`. Add a test that scans tracked product files and rejects `scli` or `shrimp-cli`, excluding exactly:

```ts
const oldNameAllowlist = new Set([
  'src/scripts/migrate-scli.ts',
  'test/migration.test.ts',
  'docs/superpowers/specs/2026-09-15-vork-cli-foundation-design.md',
  'docs/superpowers/plans/2026-09-15-vork-cli-foundation.md',
])
```

Scan `src`, `test`, `README.md`, `package.json`, and `package-lock.json`; the two docs are allowlisted only if the scan includes docs.

- [ ] **Step 2: Run the naming audit and verify current README/content fails**

Run: `npm run build && node --test dist/test/cli.test.js`

Expected: FAIL with old names in README or remaining product code/tests.

- [ ] **Step 3: Rewrite README and remove unintended old identity references**

Document these exact user flows:

```sh
npm install -g vork-cli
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

Explain both config files, precedence, project-secret prohibition, supported environment variables, Markdown/`--raw`, all three shells, and safe uninstall. Replace old temp prefixes and error examples in non-migration tests.

- [ ] **Step 4: Run full verification and inspect the package**

Run: `npm test`

Expected: PASS.

Run: `npm pack --dry-run`

Expected: package name is `vork-cli`; the package exposes the executable entry and contains no checked-in secret or unintended temporary file.

Run: `node dist/src/index.js --help`

Expected: output starts with `Usage: vcli` and lists all seven top-level command groups.

- [ ] **Step 5: Commit documentation and regression cleanup**

```bash
git add README.md src test package.json package-lock.json
git commit -m "docs: document vork-cli foundation"
```

### Task 12: Real Migration and Repository Cutover

**Files and external targets:**

- Move local repository: `/Users/maple/code/repo/shrimp-cli` → `/Users/maple/code/repo/vork-cli`
- Migrate config: `~/.config/scli/config.json` → `~/.config/vcli/config.json`
- Replace executable link: `~/.local/bin/scli` → `~/.local/bin/vcli`
- Remove compatibility link: `/Users/maple/code/repo/scli`
- Rename GitHub repository: `skyiimaple/shrimp-cli` → `skyiimaple/vork-cli`
- Update Git remote: `git@github.com:skyiimaple/vork-cli.git`

**Interfaces:**

- Consumes: the verified migration script and built `dist/src/index.js`.
- Produces: the final real installation with no old compatibility entry.

- [ ] **Step 1: Record read-only preflight state**

Run from the existing repository:

```bash
git status --short
git remote -v
ls -ld /Users/maple/code/repo/shrimp-cli /Users/maple/code/repo/scli /Users/maple/.local/bin/scli
ls -l /Users/maple/.config/scli/config.json /Users/maple/.config/vcli/config.json
```

Expected: Git worktree is clean; every existing target resolves to the expected project. A missing config path is acceptable and must be recorded before migration.

- [ ] **Step 2: Re-run release verification before touching real state**

Run: `npm test && npm pack --dry-run`

Expected: both exit zero and package identity is `vork-cli`.

- [ ] **Step 3: Run the explicit config migration and verify without printing secrets**

Run: `npm run migrate:scli`

Then inspect only path, permissions, and JSON keys using `stat` and a Node expression that prints key names, never values.

Expected: new config is valid with `0700` parent and `0600` file; old config remains only when the migration command explicitly reports failure. Stop the cutover on failure.

- [ ] **Step 4: Rename the GitHub repository and verify the canonical URL**

Use GitHub's repository settings UI to rename `skyiimaple/shrimp-cli` to `vork-cli`, then verify the repository header and canonical URL show `skyiimaple/vork-cli`. Update local origin:

```bash
git remote set-url origin git@github.com:skyiimaple/vork-cli.git
git remote -v
```

Expected: fetch and push URLs both use `vork-cli.git`.

- [ ] **Step 5: Move the local repository and rebuild the executable link**

Move the exact directory to `/Users/maple/code/repo/vork-cli`. Create `~/.local/bin/vcli` pointing to `/Users/maple/code/repo/vork-cli/dist/src/index.js`, then verify the target exists before removing `/Users/maple/.local/bin/scli` and `/Users/maple/code/repo/scli`.

Expected: `readlink` for `vcli` points to the new built entry; neither old link remains. These operations require explicit approval because they modify locations outside the repository and remove compatibility links.

- [ ] **Step 6: Run post-cutover smoke checks from the new path**

Run:

```bash
vcli --help
vcli config path
vcli config list --show-origin
vcli doctor
git status --short
git remote -v
```

Expected: `vcli` runs; config paths use `vcli`; secrets are masked; doctor has no critical installation/identity failure; Git is clean and uses the renamed remote. `scli --help` must return command not found.

- [ ] **Step 7: Push the completed commit series**

Run: `git push -u origin main`

Expected: all implementation commits are present at `skyiimaple/vork-cli` and the local branch tracks `origin/main`.
