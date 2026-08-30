# CLAUDE.md — AI operating guide for `@factoryaidan/node-aws-lambda`

> **This file is written for AI coding agents.** It is the entry point. Read the
> section that matches your task, then follow the links.
>
> - **Wiring this package into another project?** → jump to
>   [Integration quickstart](#integration-quickstart), then read
>   [`docs/INTEGRATION.md`](docs/INTEGRATION.md) for the full, mechanical guide.
> - **Debugging a project that already uses it?** → [`docs/TROUBLESHOOTING.md`](docs/TROUBLESHOOTING.md).
> - **Changing THIS repository?** → [Repo architecture](#repo-architecture-for-maintainers)
>   and [Invariants you must not break](#invariants-you-must-not-break).

---

## What this package is (one paragraph)

`node-aws-lambda` is dev tooling for building, locally executing, and deploying
AWS Lambda functions written in JavaScript or TypeScript. A consumer installs it
as a **devDependency**, adds a handful of `package.json` scripts, and drops a
`.lambda/config.json` next to their handler. The tool then owns bundle
construction end-to-end: it materializes production dependencies (including local
`workspace:*` packages in a pnpm monorepo), produces a Lambda-resolvable
`node_modules/` tree, zips it, and calls the AWS Lambda API. It is **ESM-only**
and requires **Node ≥ 24**.

- Package name: `@factoryaidan/node-aws-lambda`
- Current version: **`v0.0.5`** (pre-1.0 — breaking changes ship in patch bumps;
  see [`docs/CHANGELOG.md`](docs/CHANGELOG.md))
- Bin: `node-aws-lambda`
- Repo: `git+https://github.com/FactoryAidan/node-aws-lambda.git`

---

## Integration quickstart

This is the short version. The complete, decision-by-decision guide is
[`docs/INTEGRATION.md`](docs/INTEGRATION.md). If a human said *"use
node-aws-lambda@v0.0.5 in this project,"* do this:

**1. Confirm prerequisites.** Node ≥ 24. A package manager the tool supports:
**pnpm ≥ 10** (workspace or standalone) or **npm** (standalone, via
`package-lock.json`). Do **not** pin `"packageManager"` to a pnpm below 10 and do
**not** use `--legacy`/`force-legacy-deploy` — see
[pnpm requirements](#pnpm-requirements-read-this-before-a-monorepo-integration).

**2. Install as a devDependency** in the package that IS the Lambda (not the
workspace root):

```bash
pnpm add -D "git+https://github.com/FactoryAidan/node-aws-lambda.git#v0.0.5"
# or:  npm install --save-dev "git+https://github.com/FactoryAidan/node-aws-lambda.git#v0.0.5"
```

In a pnpm monorepo with several Lambdas, prefer a pnpm **`catalog:`** entry so the
version is pinned in one place instead of duplicated per package — see
[`docs/INTEGRATION.md`](docs/INTEGRATION.md#1-install-as-a-devdependency-in-the-lambda-package).

**3. Scaffold the per-Lambda files** from inside that package:

```bash
npx node-aws-lambda --do=setup-local
```

This creates `.lambda/config.json`, `.lambda/.env.*.example`,
`.lambda/test_data/{event,context}.json`, and a starter `src/index.js` (it never
overwrites existing files).

**4. Wire the scripts** into that package's `package.json`:

```jsonc
{
  "type": "module",
  "scripts": {
    "build":                "node-aws-lambda --do=build",
    "execute":              "node-aws-lambda --do=execute",
    "deploy-all":           "node-aws-lambda --do=deploy-all",
    "deploy-code":          "node-aws-lambda --do=deploy-code",
    "deploy-configuration": "node-aws-lambda --do=deploy-configuration",
    "deploy-variables":     "node-aws-lambda --do=deploy-variables",
    "fetch-variables":      "node-aws-lambda --do=fetch-variables",
    "setup-local":          "node-aws-lambda --do=setup-local"
  }
}
```

**5. Fill in config + credentials.** Edit `.lambda/config.json` (set
`FunctionName` and `Handler`; the AWS function must already exist). Provide
deploy-time AWS **credentials and a region** — via a `.env` at the repo root (the
tool walks up from the package dir to find it) or the machine-level `~/.aws/`
files / `AWS_PROFILE`. Region and credentials resolve independently; a missing
region surfaces first as a bare `Error: Region is missing` (set `AWS_REGION` or
`region` in `~/.aws/config`). Full reference:
[`docs/README.md`](docs/README.md#aws-credentials--region). **Never** put
`Environment.Variables` in `.lambda/config.json` (it is a hard load-time error).

**6. Verify locally** before touching the cloud:

```bash
npm run execute   # builds the bundle and runs the handler against .lambda/test_data/*
```

For a pnpm monorepo with local `workspace:*` deps, also add the workspace
excludes and confirm the bundle materializes real files — see
[`docs/INTEGRATION.md`](docs/INTEGRATION.md#4-pnpm-workspace).

---

## The `--do` operations

`node-aws-lambda --do=<op> [--verbose]`. Kebab-case only; unknown values/flags
error out (`yargs.strict()`). `--verbose` (`-v`) swaps the quiet one-line error
UX for a full stack trace.

| `--do` | Builds first? | Touches cloud? | What it does |
| :-- | :-- | :-- | :-- |
| `build` | — | no | Produce the generated bundle only. |
| `execute` | yes | no | Build, load `.lambda/.env.local`, import the handler, invoke it with `.lambda/test_data/{event,context}.json`, print the return value. |
| `deploy-code` | yes | yes | Build, zip, `UpdateFunctionCode`. |
| `deploy-all` | yes | yes | Build, `UpdateFunctionConfiguration` (no `Environment`), then `UpdateFunctionCode`. |
| `deploy-configuration` | no | yes | `UpdateFunctionConfiguration` from `.lambda/config.json`, `Environment` stripped. |
| `deploy-variables` | no | yes | Push `.lambda/.env.deployed` as `Environment.Variables`. Hard-errors if the file is missing (never clears prod vars by accident). |
| `fetch-variables` | no | yes (read) | Pull cloud `Environment.Variables` into `.lambda/.env.deployed` (backs up any existing file). |
| `setup-local` | no | no | Scaffold the `.lambda/` skeleton + `src/index.js`. |

Full file/config reference: [`docs/README.md`](docs/README.md).

---

## pnpm requirements (read this before a monorepo integration)

This is the single most common failure mode, so it has its own note.

- **Use pnpm ≥ 10.** From pnpm v10, `pnpm deploy` **refuses** a workspace with
  non-injected `workspace:*` dependencies (`ERR_PNPM_DEPLOY_NONINJECTED_WORKSPACE`).
- The tool handles this itself: every internal `pnpm deploy` is invoked with
  `--config.inject-workspace-packages=true --config.node-linker=hoisted`
  (see `PNPM_PRODUCTION_DEPLOY_FLAGS` in
  [`src/Helpers/PackageManager/index.js`](src/Helpers/PackageManager/index.js)).
  Together these make workspace deps — and their transitive workspace deps —
  land in the bundle as **real, hoisted, symlink-free files**.
- **Do NOT** work around the gate with `--legacy` / `force-legacy-deploy`
  (produces a symlinked layout Lambda can't load) or by pinning
  `"packageManager": "pnpm@9.x"`. Both are anti-patterns this version exists to
  remove.
- The consumer needs **no** `inject-workspace-packages` / `node-linker` entry in
  their `pnpm-workspace.yaml` or `.npmrc`; the tool passes them per-command.
- Diagnostic gotcha: `pnpm config get inject-workspace-packages` returns
  `undefined` even when set in `pnpm-workspace.yaml` — it does not reflect
  workspace-yaml settings. Don't use it to judge configuration.

---

## Repo architecture (for maintainers)

Entry point `cli.js` → [`src/Cli/index.js`](src/Cli/index.js) parses `--do` and
dispatches to a `Lambda` method.

```
src/
├─ Cli/          argv parsing, credential .env load, error UX + hints
├─ Lambda/       orchestration: build(), execute(), deploy*(), fetch/deployVariables()
├─ Setup/        --do=setup-local scaffolding (+ Content/ templates)
└─ Helpers/
   ├─ Config/         loads .lambda/config.json; resolves all hardcoded paths; workspace-root walk-up
   ├─ Package/        resolvePackageDir() (cwd walk-up, then INIT_CWD fallback)
   ├─ PackageManager/ detectPackageManager(); Pnpm/Npm materialize + tsc; the pnpm deploy flags
   ├─ Filesystem/     listRecursive / pruneDirectoryRecursively / removeSymlinksEscapingDirectory
   ├─ System/         thin node:fs / node:child_process wrappers (full-word names)
   ├─ Zip/            adm-zip wrapper; follows symlinks so bundle content is materialized
   └─ Errors/         ExpectedError marker for user-facing operational failures
```

**The build pipeline** (`Lambda.build()`):

1. `rm -rf` the generated `bundle/` and `deps/`.
2. Detect package manager and TS vs JS (TS = package-local `tsconfig.json`).
3. **Materialize**: pnpm workspace → `pnpm deploy` (with the inject+hoisted
   flags) from the workspace root into an **OS temp staging dir**, then
   `copyPathRecursively` into the generated target. npm → `npm install --omit=dev`
   into the target. TS → compile into `bundle/`, stage prod deps in `deps/`,
   copy runtime artifacts across.
4. **Finalize** (`#finalizeBundle`): strip symlinks that escape the bundle
   (pnpm's self-referential virtual-store links), remove any pnpm workspace-mirror
   ghost, prune dev/tool-only files on disk, validate the handler file exists.
5. Deploy paths then zip the bundle and call the AWS SDK.

Generated output lives at `<workspaceRoot|packageDir>/.node-aws-lambda/generated/<FunctionName>/{bundle,deps}`
— in a pnpm workspace this is the **workspace root**, never nested per-package.

---

## Invariants you must not break

When editing this repo, preserve these — each exists because of a real failure:

1. **`Environment.Variables` never rides along with code/config deploys.** It is
   a hard error in `.lambda/config.json`, stripped from the config loader, and
   re-stripped in the `UpdateFunctionConfiguration` payload builder. Only
   `--do=deploy-variables` pushes it.
2. **The generated dir is namespaced by sanitized `FunctionName`** and rooted at
   the workspace root (pnpm) so package renames don't move artifacts and pnpm
   never treats build output as a workspace package.
3. **Symlink safety.** `pruneDirectoryRecursively` uses `lstat` (never follows
   links); `removeSymlinksEscapingDirectory` strips links whose realpath escapes
   the bundle (the `ENAMETOOLONG` self-reference class); `copyPathRecursively`
   uses `verbatimSymlinks` so relative links aren't rewritten to soon-deleted
   absolute staging paths. Don't "simplify" these back to naive versions.
4. **pnpm deploy uses `PNPM_PRODUCTION_DEPLOY_FLAGS`, not env vars.** pnpm v11
   ignores `NPM_CONFIG_NODE_LINKER`. Keep node-linker/injection as command flags.
5. **Paths are hardcoded relative to the package dir.** No CLI path flags, no
   env overrides. `resolvePackageDir()` walks up from cwd before `INIT_CWD`.

---

## Testing & debugging

- **Run the suite:** `npm test` (i.e. `node --test tests/*.test.js`). All tests
  are hermetic — they build fixtures in `os.tmpdir()`, point `LAMBDA_PACKAGE_DIR`
  at them, inject a mock AWS client, and put **fake `npm`/`pnpm` binaries on
  `PATH`** so no real package manager or AWS call happens.
- **Writing coverage → [`docs/TESTING.md`](docs/TESTING.md).** It documents the
  `LAMBDA_PACKAGE_DIR` hook, mock injection, the two fake-binary patterns
  (arg-capture vs. bundle-materialization), assertion recipes, a full worked
  example, and the **known coverage gaps** to fill next (chiefly a real-pnpm
  workspace integration test).
- **Test map:** `package-manager.test.js` (detection + deploy args),
  `bundle-prune.test.js` + `zip-ignore-patterns.test.js` (prune/zip/symlink
  safety), `lambda-deploy.test.js` (build/deploy/variables behavior),
  `config-enforcement.test.js` (the `Environment.Variables` guards),
  `env-resolution.test.js` + `env-walkup.test.js` (path/credential resolution),
  `package-resolver.test.js` (`resolvePackageDir`).
- **Debugging a real consumer project:** the playbook lives in
  [`docs/TROUBLESHOOTING.md`](docs/TROUBLESHOOTING.md) — `--verbose`, inspecting
  `.node-aws-lambda/generated/<fn>/bundle/`, and the raw `pnpm deploy` probe.

---

## Maintainer conventions

- **Bump the version and add a `docs/CHANGELOG.md` entry for any behavior
  change**, and an upgrade note in [`docs/MIGRATION.md`](docs/MIGRATION.md).
  Pre-1.0, breaking changes are acceptable — call them out explicitly.
- **Code style:** match the surrounding files — tab indentation, aligned
  colons, full-word helper names, domain code goes through `Helpers/System`
  rather than importing `node:fs`/`node:child_process` directly.
- **CLI side effects:** the `.cursor/rules/human-run-cli-commands.mdc` rule asks
  that non-read-only commands (installs, builds, deploys) be run by the human
  operator in this repo. Prefer proposing commands over running them against the
  working tree; scratch-dir experiments are fine.

## Document index

| Doc | Purpose |
| :-- | :-- |
| [`docs/INTEGRATION.md`](docs/INTEGRATION.md) | Full consumer wiring guide (pnpm workspace, npm standalone, TypeScript). |
| [`docs/TROUBLESHOOTING.md`](docs/TROUBLESHOOTING.md) | Symptom → cause → fix debugging playbook. |
| [`docs/TESTING.md`](docs/TESTING.md) | How to write test coverage: harness patterns, mocks, worked example, coverage gaps. |
| [`docs/README.md`](docs/README.md) | Usage reference: directory layout, env-file semantics, deploy model. |
| [`docs/CHANGELOG.md`](docs/CHANGELOG.md) | Per-version changes. |
| [`docs/MIGRATION.md`](docs/MIGRATION.md) | Version-to-version upgrade steps. |
