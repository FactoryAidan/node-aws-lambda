# Version(s)

### 🏷️`v0.0.5` - `2026-07`

⚠️ **Breaking release.** Workspace (`workspace:*`) dependencies now bundle and
run on modern pnpm (v10/v11), with no consumer configuration and no version
pinning.

#### `pnpm deploy` now requests injection + hoisting via command flags

`build` / `execute` / `deploy-*` invoke `pnpm deploy` with two explicit flags:

```text
pnpm --config.inject-workspace-packages=true --config.node-linker=hoisted \
     --filter <pkg> deploy --prod <target>
```

**Why.** Starting with pnpm v10, `pnpm deploy` **refuses** a workspace that has
non-injected `workspace:*` dependencies (`ERR_PNPM_DEPLOY_NONINJECTED_WORKSPACE`)
unless `inject-workspace-packages=true` is set. Even once it proceeds, pnpm's
default `node-linker` emits a symlinked `.pnpm` layout that AWS Lambda's runtime
cannot traverse. The two flags make pnpm materialize every `workspace:*`
dependency — including transitive ones — as **real, hoisted, symlink-free files**
in the bundle.

**What changed from `v0.0.4`.** The previous release requested the hoisted
layout via an `NPM_CONFIG_NODE_LINKER=hoisted` **environment variable**. pnpm
v11 **silently ignores** that env var (and npm warns it is unknown), so on pnpm
v10/v11 the bundle came out symlinked and workspace deps failed to resolve at
runtime. The env var has been removed in favor of the command flags above, which
pnpm honors on every supported version. No `--legacy` / `force-legacy-deploy`,
no `inject-workspace-packages` / `node-linker` settings in your
`pnpm-workspace.yaml` or `.npmrc`, and no `"packageManager"` pin to an old pnpm
are required. (A monorepo still adds the usual `catalog:` and `packages:` entries
to `pnpm-workspace.yaml` — see [`INTEGRATION.md`](./INTEGRATION.md); the point is
that node-aws-lambda no longer needs *deploy-behavior* settings there.)

#### Copy step preserves symlinks verbatim

`copyPathRecursively` (the staging → bundle copy for pnpm workspaces) now passes
`verbatimSymlinks: true`. The hoisted layout is normally symlink-free, so this is
defensive: `cpSync`'s default rewrites a relative symlink to an absolute path
rooted in the staging directory, which is deleted immediately after the copy —
leaving any residual link dangling. Verbatim keeps the copy faithful.

### 🏷️`v0.0.4` - `2026-05`

⚠️ **Breaking release.** node-aws-lambda now owns bundle construction.
Checked-in `.node-aws-lambda/config.json` files and `build.command` are no
longer required.

Generated artifacts now live under:

```text
.node-aws-lambda/generated/<FunctionName>/
├─ bundle/
└─ deps/
```

JavaScript Lambdas are materialized into `bundle/`. TypeScript Lambdas are
detected by a package-local `tsconfig.json`; compiled JavaScript is emitted into
`bundle/`, production dependencies are staged in `deps/`, and only runtime
artifacts are copied into the final bundle.

Generated directory names are derived from `.lambda/config.json` `FunctionName`
and sanitized into a single safe path segment.

#### Pnpm workspace deploy avoids source-package mirror artifacts

Pnpm materialization now runs from the workspace root with an explicit package
selector when the Lambda package is inside a pnpm workspace. Pnpm deploy writes
to an OS temporary staging directory first, then node-aws-lambda copies the
completed production tree into the generated target. Pnpm is no longer invoked
against the source package or final workspace artifact path in a way that
creates a package-local `.node-aws-lambda/generated/...` mirror that then has to
be cleaned up.

Package-manager commands are now executed with argument arrays instead of
hand-built shell strings, with Windows `.cmd` launcher support preserved for
npm/pnpm.

### 🏷️`v0.0.3` - `2026-04`

⚠️ **Breaking release.** Upgrading from `0.0.2` requires filesystem and script
migration in every Lambda package. See
[`MIGRATION.md`](./MIGRATION.md).

#### New required file: `.node-aws-lambda/config.json`

Every Lambda package must now contain a `.node-aws-lambda/config.json` with:

```json
{ "build": { "command": "<shell command>" } }
```

`build.command` is executed (with stdio inherited) in the package directory
before every deploy of code, and before every local `--do=execute`. Its job
is to populate `.node-aws-lambda/bundle/` with a zippable tree. The tool has
no opinion on pnpm / npm / yarn / tsc / esbuild - run whatever you need.

See the "`build.command` examples" matrix in the README for starting templates.

#### Hardcoded filesystem layout

All paths consumed or produced by node-aws-lambda are now hardcoded relative
to the package directory. No CLI flags, no env-var overrides, no legacy
fallbacks:

| File / directory                      | Purpose                                                         |
| :------------------------------------ | :-------------------------------------------------------------- |
| `.lambda/config.json`                 | AWS `UpdateFunctionConfigurationCommandInput` payload           |
| `.lambda/.env.deployed`               | Variables pushed by `--do=deploy-variables` ONLY                |
| `.lambda/.env.local`                  | Loaded into `process.env` by `--do=execute` only                |
| `.lambda/test_data/event.json`        | `event` argument for `--do=execute`                             |
| `.lambda/test_data/context.json`      | `context` argument for `--do=execute`                           |
| `.node-aws-lambda/config.json`        | Tool config (`build.command`)                                   |
| `.node-aws-lambda/bundle/`            | Output of `build.command`, input to `UpdateFunctionCode`        |

#### Environment.Variables is now a deliberate, separate command

-   `--do=deploy-configuration` and `--do=deploy-all` **never** touch
    `Environment.Variables` - full stop. They strip `Environment` entirely
    from the `UpdateFunctionConfiguration` payload.
-   `--do=deploy-variables` is the only way to push `Environment.Variables`
    to the cloud. It reads `.lambda/.env.deployed` and hard-errors if that
    file is missing - there is no "push nothing" default that could clobber
    production variables by accident.
-   `.lambda/config.json` containing `Environment.Variables` is a load-time
    hard error. Two layers of defense so the field cannot leak into a deploy.

#### Build is automatic for deploy-code / deploy-all, but only for those

| `--do`                   | Runs `build.command`? |
| :----------------------- | :-------------------- |
| `build`                  | Yes                   |
| `deploy-all`             | Yes                   |
| `deploy-code`            | Yes                   |
| `deploy-configuration`   | No                    |
| `deploy-variables`       | No                    |
| `execute`                | Yes                   |
| `setup-local`            | No                    |

Each build first `rm -rf`'s `.node-aws-lambda/bundle/` so stale files never
ship to AWS.

#### Split env files

`.lambda/.env` (which in `0.0.2` populated both local execution and cloud
`Environment.Variables`) is gone. In `0.0.3`:

-   `.lambda/.env.deployed` ⇒ cloud only (via explicit `--do=deploy-variables`)
-   `.lambda/.env.local` ⇒ local only (auto-loaded by `--do=execute`)

#### Removed CLI flags / aliases / env vars

| Removed                                  | Replacement                         |
| :--------------------------------------- | :---------------------------------- |
| `--deploy-env-file`                      | Nearest `.env` via walk-up from `$packageDir` |
| `--lambda-env-file`                      | (removed concept; see split env files) |
| `--bundle-dir`                           | Hardcoded to `.node-aws-lambda/bundle` |
| `--testEventFileLocation`                | Hardcoded to `.lambda/test_data/event.json` |
| `--testContextFileLocation`              | Hardcoded to `.lambda/test_data/context.json` |
| `AWS_LAMBDA_DEPLOY_ENV_FILE` env var     | Walk-up only                        |
| `AWS_LAMBDA_ENV_FILE` env var            | (removed concept)                   |
| `AWS_LAMBDA_SOURCE_DIR` env var          | Hardcoded bundle dir                |
| `--do=deploy` (camelCase alias)          | `--do=deploy-all`                   |
| `--do=deployCode` (camelCase alias)      | `--do=deploy-code`                  |
| `--do=deployConfiguration` (alias)       | `--do=deploy-configuration`         |
| `--do=setupLocal` (alias)                | `--do=setup-local`                  |
| `lambda.config.js` (v0.0.1 fallback)     | `.lambda/config.json` only          |
| Flat `test.event.json` / `test.context.json` | `.lambda/test_data/*` only      |

#### New `--do` operations

-   `--do=build` — run the configured `build.command` without deploying.
-   `--do=deploy-variables` — push `.lambda/.env.deployed` to cloud only.

#### Quieter CLI errors

-   All errors print as a single red line (`❌  <message>`) by default. Pass
    `--verbose` on any `--do` to restore a full stack trace.
-   New `ExpectedError` marker class in `src/Helpers/Errors/` for errors that
    are authored as user-facing operational conditions (missing config file,
    forbidden config shape, missing `.env.deployed`, missing test data, etc.).
    The CLI omits the `"<ClassName>: "` prefix for these so the message alone
    reads naturally.
-   Removed the `throw new Error( error )` wrappers in `Lambda/index.js` that
    discarded the real AWS SDK error stack. AWS SDK errors now propagate with
    their original stack; `--verbose` renders the real call chain.
-   Credential errors (`CredentialsProviderError`, `CredentialsError`) now
    print an operator hint explaining the three ways to provide credentials
    (repo-root `.env` walk-up, `AWS_PROFILE`, default SDK credential chain)
    and whether a `.env` file was actually discovered and loaded at startup.

#### Package-directory resolution

-   `resolvePackageDir()` now walks up from `process.cwd()` **before** consulting
    `process.env.INIT_CWD`. Fixes a regression where
    `pnpm --filter <pkg> run <script>` invoked from the workspace root resolved
    to the workspace root (because pnpm sets `INIT_CWD` to the invoker's cwd,
    which has its own `package.json`) instead of the target package.

#### Deployment zip: working ignore patterns

The default set of ignore patterns applied at zip time were previously written
with Windows-style trailing backslashes (`\\.lambda\\\\`, `\\.node-aws-lambda\\\\`,
`test_data\\\\`, `@factoryaidan\\\\`) that could never match a POSIX basename.
As a result, the deployment zip silently included `.lambda/`, `.node-aws-lambda/`,
and `test_data/` despite the code appearing to exclude them. `*.md` wasn't listed
at all. `package\\.lock` also had a stray `.` and never matched `package-lock.json`.

Rewrote `Lambda.defaultIgnorePatterns` with anchored, basename-accurate regexes:

-   `.DS_Store`, `.env*`, `.git` / `.gitignore`, `.npmrc`, `package-lock.json` — scalar safety.
-   `.lambda/` and `.node-aws-lambda/` — whole-subtree skip (tool-only directories).
-   Any `*.md` file — docs never belong in the Lambda runtime.

Scoped `node_modules` packages (e.g. `@factoryaidan/...`) are now preserved in
the zip; the previous pattern tried to drop them and was both broken and wrong.

The same filter now runs at the tail of `build()` against the bundle directory
itself, so `.node-aws-lambda/bundle/` on disk always mirrors exactly what will
be zipped and uploaded. You can `cd` into any Lambda's bundle and inspect the
deployable contents directly - no more phantom `.lambda/`, `.node-aws-lambda/`,
`.env*`, or `*.md` files hanging around locally only to get stripped at zip
time. The zip-time filter is retained as defense-in-depth for any custom
`build.command` that writes into the bundle after `node-aws-lambda`'s prune
step.

Symlink-safety: `pruneDirectoryRecursively` uses `lstatSync` rather than
`statSync`, so it never follows symlinks. This matters because `pnpm deploy`
populates `node_modules/` and `node_modules/.pnpm/node_modules/` with symlinks
into the virtual store; some of those can be broken, circular, or point
outside the bundle. Previously, a single broken symlink caused `build` to
abort with `ENOENT`. Now:

-   A symlink whose basename matches an ignore pattern is unlinked (the link
    itself, never the target).
-   A non-matching symlink is left alone and not descended into.
-   Any `readdir` / `lstat` / unlink failure on an individual entry is logged
    as a warning and the walk continues.

`listRecursive` (used by the zip step) was hardened the same way: stat failures
on individual entries log a warning and skip, instead of crashing the whole
deploy.

#### Build: strip self-referential symlinks from the bundle

`pnpm deploy --prod <bundle>` places a self-referential symlink for the
deployed package itself inside the bundle's virtual store, e.g.:

```
<bundle>/node_modules/.pnpm/node_modules/<pkg> -> ../../../../..
```

That target resolves back to the *source* package directory on disk, which in
turn contains `.node-aws-lambda/bundle/` — so any tool that walks the tree
(a later `pnpm install`, an IDE indexer, `find`, zip tooling, ...) will
recurse forever until it hits `ENAMETOOLONG`. Reproduces easily by running
`pnpm --filter <pkg> run build` a second time with the previous bundle still
on disk.

`build()` now runs `removeSymlinksEscapingDirectory( bundleDirectory )`
immediately after the `build.command` returns. It scans the bundle, resolves
every symlink it finds, and unlinks the ones whose real path escapes the
bundle (or is broken). Symlinks that stay inside the bundle — the legitimate
virtual-store wiring for `require('mysql2')` etc. — are preserved.

#### Build: force hoisted `node_modules/` so zipped bundles resolve in Lambda

**Symptom.** A deployed Lambda fails at cold-start with, e.g.:

```
Runtime.ImportModuleError: Error: Cannot find module '@smithy/config-resolver'
Require stack:
- /var/task/node_modules/@aws-sdk/client-lambda/dist-cjs/index.js
```

Locally, `--do=execute` works fine. The failure only happens in the cloud.

**Cause.** `pnpm deploy --prod <bundle>` defaults to the **symlinked** layout:

```
<bundle>/node_modules/
├─ @aws-sdk/client-lambda   → ../.pnpm/@aws-sdk+client-lambda@x/node_modules/@aws-sdk/client-lambda
└─ .pnpm/
   ├─ @aws-sdk+client-lambda@x/node_modules/
   │   ├─ @aws-sdk/client-lambda/                  ← real files
   │   └─ @smithy/config-resolver                  → ../../../@smithy+config-resolver@y/node_modules/@smithy/config-resolver
   └─ @smithy+config-resolver@y/node_modules/@smithy/config-resolver/   ← real files
```

Locally that works because Node follows real-path from the caller back into
`.pnpm/`, and transitive `@smithy/*` lookups resolve to the sibling symlink.
In the cloud, two things break that:

1.  The zip step follows symlinks at write time, flattening
    `@aws-sdk/client-lambda` out of `.pnpm/` and into
    `/var/task/node_modules/@aws-sdk/client-lambda/...`.
2.  From that flattened location, Node's resolver walks up the standard
    `node_modules/` chain but never finds `@smithy/config-resolver`: it only
    lives inside `.pnpm/<parent>+<ver>/node_modules/`, which is not a valid
    upward path from the caller's new (flattened) location.

**Fix.** `build()` now spawns `build.command` with
`NPM_CONFIG_NODE_LINKER=hoisted` in the child environment. pnpm therefore
produces a fully hoisted, symlink-free `node_modules/` — every transitive
dep (including `@smithy/config-resolver`) is materialized at top level —
and the zip becomes a standard, Lambda-resolvable tree.

Side effects:

-   The `.pnpm/` virtual store no longer exists in the bundle. Smaller zip,
    cleaner inspection, no more self-referential symlink surprises.
-   `removeSymlinksEscapingDirectory()` effectively becomes a no-op but is
    retained defensively for users whose `build.command` still produces
    symlinks (e.g. custom scripts).

Override: a user whose `build.command` needs a different linker can prefix
their command, e.g. `"NPM_CONFIG_NODE_LINKER=isolated pnpm deploy …"`. The
shell applies inline env *after* the spawn env, so the override wins.

#### Internal

-   New `src/Helpers/System/` module wraps `node:fs` and `node:child_process`
    with descriptive, full-word function names (e.g. `removeDirectoryRecursively`,
    `executeShellCommand`). Domain code no longer imports from `node:fs` directly.
-   `Lambda` default export is now the class, not a singleton instance. Construct
    with `new Lambda()` - or `new Lambda({ client, waitUntilFunctionUpdated })`
    for testing with mocks.

### 🏷️`v0.0.2` - `2025-04`

-   Updated for Node.js `v22` compatibility.
-   Running `execute` from the CLI now console.logs the return value from the Lambda handler.
-   Running `update-configuration` now shows more values than just `.env` values.
-   Changed suggested CLI commands to be a _kebab-case_ instead of _camelCase_.
-   For cleanliness, refactored configuration files to live in a `.lambda/` sub-folder rather than the project root.

### 🏷️`v0.0.1` - `2022-03`

-   Node.js `v14` compatibility 😅.
