# Troubleshooting & debugging `node-aws-lambda`

> **Audience: an AI agent (or engineer) diagnosing a failing build/execute/deploy.**
> Start with [§1 the diagnostic loop](#1-the-diagnostic-loop-do-this-first), then
> jump to the matching symptom in [§2](#2-symptom--cause--fix).

## 1. The diagnostic loop (do this first)

Run these three probes in order. They isolate *where* the failure is —
configuration, the bundle, or the cloud — in about a minute.

**Probe A — re-run with a full stack trace.** Every operation accepts `--verbose`:

```bash
npx node-aws-lambda --do=execute --verbose
```

By default errors print as a single `❌ <message>` line (intentionally quiet).
`--verbose` restores the stack and, for credential failures, an explicit hint
listing the three ways to supply AWS creds.

**Probe B — inspect the materialized bundle on disk.** The generated tree mirrors
exactly what would be zipped and uploaded:

```bash
npm run build
# workspace root in a pnpm monorepo; package dir for npm standalone:
BUNDLE=.node-aws-lambda/generated/<FunctionName>/bundle
ls -la "$BUNDLE"                                   # is the handler file present?
ls -la "$BUNDLE"/node_modules/<a-dependency>       # real dir = good; symlink/missing = bad
find "$BUNDLE" -type l                             # how many symlinks survived? (should be ~0)
```

`<FunctionName>` is the value from `.lambda/config.json`, sanitized to a safe path
segment.

**Probe C — run the raw package-manager deploy the tool runs.** This tells you
whether the problem is pnpm/npm or node-aws-lambda's handling of their output:

```bash
# pnpm (from the workspace root):
pnpm --config.inject-workspace-packages=true --config.node-linker=hoisted \
     --filter <package-name> deploy --prod /tmp/probe
ls -la /tmp/probe/node_modules/<workspace-dep>     # real dir = correct
```

If Probe C produces real files but the tool's bundle is broken, the issue is in
node-aws-lambda (file an issue / read `src/Lambda/#finalizeBundle`). If Probe C
itself errors or emits symlinks, the issue is pnpm config/version.

---

## 2. Symptom → cause → fix

### `ERR_PNPM_DEPLOY_NONINJECTED_WORKSPACE`
> *"By default, starting from pnpm v10, we only deploy from workspaces that have
> inject-workspace-packages=true set."*

- **Cause:** pnpm ≥ 10 refuses to deploy `workspace:*` deps unless injection is
  enabled. Seen when node-aws-lambda is **older than 0.0.5** (which didn't pass
  the flag) or when `pnpm` itself is invoked without it.
- **Fix:** upgrade to `node-aws-lambda@v0.0.5+` — it passes
  `--config.inject-workspace-packages=true` on every deploy. Do **not** "fix" it
  with `--legacy`/`force-legacy-deploy` (that's the next symptom).

### `removed broken symlink … @scope/pkg` → `Cannot find package '@scope/pkg'`
- **Cause:** the deploy produced a **symlinked** layout (pnpm's default
  `node-linker`, or a `--legacy`/`force-legacy-deploy` deploy). The staging→bundle
  copy rewrote the relative symlink to an absolute path into the temp staging dir,
  which was then deleted; finalize stripped the now-dangling link.
- **Fix:** remove `--legacy` / `force-legacy-deploy` and any
  `"packageManager": "pnpm@9.x"` pin; use `node-aws-lambda@v0.0.5+`, which forces
  `--config.node-linker=hoisted` (real files, no symlinks).

### Handler resolves on `--do=execute` but Lambda cold-start throws `Runtime.ImportModuleError: Cannot find module …`
- **Cause:** a non-hoisted / partially-symlinked `node_modules` was zipped; the
  local Node resolver followed real paths but the flattened cloud tree can't.
- **Fix:** upgrade to ≥ 0.0.5. Confirm via Probe B that
  `bundle/node_modules/<dep>` (including transitive deps) are **real directories**.

### `<config path> must not define \`Environment.Variables\``
- **Cause:** `.lambda/config.json` contains `Environment.Variables` — forbidden by
  design so code/config deploys can never clobber prod variables.
- **Fix:** move them to `.lambda/.env.deployed`, push with `--do=deploy-variables`.

### `--do=deploy-variables requires …/.lambda/.env.deployed to exist`
- **Cause:** the file is missing. The tool hard-errors rather than clearing cloud
  vars by accident.
- **Fix:** create `.lambda/.env.deployed` (copy `.env.deployed.example`), or run
  `--do=fetch-variables` first to pull current cloud values.

### `Generated bundle is missing configured handler file`
- **Cause:** `Handler` in `config.json` doesn't match a file in the bundle —
  common for TypeScript when `rootDir` isn't `"."` so the `src/` prefix is lost.
- **Fix:** set `compilerOptions.rootDir: "."`; confirm `Handler` is
  `"<path-without-.js>.<exportName>"` (e.g. `src/index.handler`).

### `Error: Region is missing`
- **Cause:** the AWS SDK resolved no region. Region is resolved **independently of
  credentials and fails first** — you hit this before any credentials error.
  Unlike the credentials error, the CLI prints this one **bare**, with no hint.
- **Fix:** set a region in any one place: `AWS_REGION=<r>` in the project `.env`;
  `region = <r>` under `[default]` (or `[profile <name>]`) in `~/.aws/config`; or
  export `AWS_REGION` / `AWS_DEFAULT_REGION`. Full setup: the **AWS credentials &
  region** section of [`README.md`](README.md#aws-credentials--region).

### Credentials error (`CredentialsProviderError`, "could not load credentials")
- **Cause:** region resolved, but no usable AWS credentials in the SDK chain.
  (If you haven't set a region yet, you'll see `Region is missing` first — fix
  that before this appears.)
- **Fix:** put creds in a `.env` at the repo root (the tool walks up from the
  package dir, stopping at `$HOME`), in `~/.aws/credentials`, `export AWS_PROFILE=<name>`,
  or rely on an IAM role / SSO. Re-run with `--verbose` — the hint says whether a
  `.env` was found and loaded.

### `pnpm install` / IDE / `find` hangs or hits `ENAMETOOLONG`
- **Cause:** pnpm is walking node-aws-lambda's generated build output, whose
  virtual store contains self-referential symlinks.
- **Fix:** add workspace excludes so pnpm ignores build output:
  ```yaml
  packages:
    - '!**/.node-aws-lambda/**'
    - '!**/node_modules/**'
  ```

### `Unable to detect package manager`
- **Cause:** neither a pnpm workspace / `pnpm-lock.yaml` nor a `package-lock.json`
  was found for the package.
- **Fix:** ensure the package has a lockfile (`pnpm install` or `npm install`) or
  lives inside a pnpm workspace.

### Wrong package resolved (`pnpm --filter <pkg> run …` from repo root targets the root)
- **Cause / status:** handled — `resolvePackageDir()` walks up from `cwd` before
  consulting `INIT_CWD`. If you still see it, confirm you're on ≥ 0.0.3 and that
  the target package has its own `package.json`.

---

## 3. Reproducing quickly

The most reliable minimal reproduction of a workspace-dep issue is a two-package
pnpm workspace (`app` depends on `@scope/lib` via `workspace:*`), `pnpm install`,
then `--do=execute`. If `execute` returns the value exported through the
workspace dep, the path works. This is the exact shape the maintainer test suite
and the v0.0.5 verification used.

## 4. Where the logic lives (for deeper dives)

| Behavior | File |
| :-- | :-- |
| `--do` dispatch, error UX, credential hint | [`src/Cli/index.js`](../src/Cli/index.js) |
| build/deploy/execute orchestration, finalize | [`src/Lambda/index.js`](../src/Lambda/index.js) |
| pnpm/npm materialize + the deploy flags | [`src/Helpers/PackageManager/index.js`](../src/Helpers/PackageManager/index.js) |
| symlink stripping, prune, recursive list | [`src/Helpers/Filesystem/index.js`](../src/Helpers/Filesystem/index.js) |
| path resolution, config load, workspace root | [`src/Helpers/Config/index.js`](../src/Helpers/Config/index.js) |
| zip (follows symlinks to materialize content) | [`src/Helpers/Zip/index.js`](../src/Helpers/Zip/index.js) |
