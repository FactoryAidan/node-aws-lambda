# What's this?

A small tool to locally develop, test, and deploy code meant to run as an
AWS Lambda. Target a single Lambda, a pnpm / npm / yarn workspace of them,
plain JavaScript or TypeScript.

# Getting started

>   **This page is the single-Lambda quickstart** (the Lambda package is your
>   project root). **For a pnpm monorepo** — multiple Lambdas and/or local
>   `workspace:*` deps — follow [`INTEGRATION.md`](./INTEGRATION.md) instead: you
>   install the tool per-Lambda-package (via a pnpm `catalog:` entry) and add a
>   couple of `pnpm-workspace.yaml` entries.

>   Assumes you already have a project folder, did `npm init;`, and installed
>   this package as a devDependency of that package.

```bash
pnpm add --save-dev "git+https://github.com/FactoryAidan/node-aws-lambda.git#v0.0.5";
```

```bash
npm install --save-dev "git+https://github.com/FactoryAidan/node-aws-lambda.git#v0.0.5";
```

### 1️⃣ Make an AWS Lambda in the AWS console

_The function has to exist before this package can update it._

### 2️⃣ Scaffold configuration files

```bash
npm run setup-local;
```

Then populate:

-   `.env` (at the repo root, or nearest ancestor of the package dir) —
    deploy-time AWS IAM credentials. node-aws-lambda walks up from the
    package directory to find it.
-   `.lambda/config.json` — AWS function configuration. Conforms to
    [`UpdateFunctionConfigurationCommandInput`](https://docs.aws.amazon.com/AWSJavaScriptSDK/v3/latest/clients/client-lambda/interfaces/updatefunctionconfigurationcommandinput.html).
    **Must not contain `Environment.Variables`**.

### 3️⃣ Wire scripts

```json
{
  "type": "module",
  "scripts": {
    "build":                "node-aws-lambda --do=build",
    "deploy-all":           "node-aws-lambda --do=deploy-all",
    "deploy-code":          "node-aws-lambda --do=deploy-code",
    "deploy-configuration": "node-aws-lambda --do=deploy-configuration",
    "deploy-variables":     "node-aws-lambda --do=deploy-variables",
    "fetch-variables":      "node-aws-lambda --do=fetch-variables",
    "execute":              "node-aws-lambda --do=execute",
    "setup-local":          "node-aws-lambda --do=setup-local"
  }
}
```

# Directory structure

```
project/
├─ .env                               👀 deploy-time AWS IAM credentials (walk-up target)
├─ .lambda/
│   ├─ config.json                    👀 AWS UpdateFunctionConfigurationCommandInput
│   ├─ .env.deployed                  👀 Pushed to cloud by --do=deploy-variables ONLY
│   ├─ .env.local                     👀 Loaded by --do=execute ONLY
│   ├─ test_data/
│   │   ├─ event.json
│   │   └─ context.json
│   └─ README.md
├─ src/
│   └─ index.js
└─ package.json
```

# How does deploy work?

`--do=build`, `--do=deploy-code`, and `--do=deploy-all` each build a generated
bundle under `.node-aws-lambda/generated/<FunctionName>/bundle/`, where
`FunctionName` comes from `.lambda/config.json`. node-aws-lambda zips that tree
and sends it to AWS.

JavaScript packages are materialized directly into the generated bundle.
TypeScript packages are detected by a package-local `tsconfig.json`; they are
compiled into the generated bundle while production dependencies are staged
under `.node-aws-lambda/generated/<FunctionName>/deps/` and copied into the
final bundle.

`--do=deploy-configuration` sends `.lambda/config.json` (minus `Environment`)
to AWS. It does **not** build, and it does **not** touch
`Environment.Variables`.

`--do=deploy-variables` sends `.lambda/.env.deployed` values to AWS as
`Environment.Variables`. If the file is missing, the command hard-errors
instead of silently clearing production variables.

# Build defaults

No `.node-aws-lambda/config.json` is required. The tool detects pnpm workspaces
or `pnpm-lock.yaml` and uses `pnpm deploy --prod` internally to materialize
production dependencies into the generated artifact directories. In pnpm
workspaces, that internal deploy runs from the workspace root with an explicit
package selector and an OS temporary staging directory, then copies the
completed production tree into the generated target. Source packages do not
receive transient `.node-aws-lambda/generated/...` mirror artifacts. Standalone
npm packages are detected by `package-lock.json` and use `npm install
--omit=dev` inside the generated artifact directories.

The internal pnpm deploy is invoked with
`--config.inject-workspace-packages=true --config.node-linker=hoisted` so that
local `workspace:*` dependencies — and their transitive workspace dependencies —
are materialized into the bundle as real, hoisted, symlink-free files that AWS
Lambda can resolve at runtime.

## Local (`workspace:*`) dependencies in a pnpm workspace

Local packages are consumed the normal pnpm way — no special setup:

```jsonc
// packages/my-lambda/package.json
{
  "dependencies": {
    "@myscope/shared": "workspace:*"
  }
}
```

Requirements and notes:

-   **pnpm v10 or newer.** node-aws-lambda passes the deploy flags pnpm needs to
    inject and hoist workspace packages. Do **not** pin `"packageManager"` to a
    pre-v10 pnpm, and do **not** enable `--legacy` / `force-legacy-deploy`
    (that produces a symlinked layout Lambda can't load).
-   No `inject-workspace-packages` or `node-linker` entry is needed in your
    `pnpm-workspace.yaml` / `.npmrc`; the tool sets them per-command.
-   Shared packages should expose their runtime files via `main` / `exports` and
    a `files` allow-list so `pnpm deploy` packs the right tree.
-   Recommended workspace hygiene — keep pnpm out of generated build output:
    ```yaml
    # pnpm-workspace.yaml
    packages:
      - 'src/functions/**'
      - 'packages/*'
      - '!**/.node-aws-lambda/**'
      - '!**/node_modules/**'
    ```

Sanity check a bundle:

```bash
npm run execute        # workspace deps resolve if the handler runs
# or inspect the generated tree:
ls -la .node-aws-lambda/generated/<FunctionName>/bundle/node_modules/@myscope/
#   real directories = good; symlinks = wrong pnpm version/mode
```

Old pre-v0.0.4 generated directories such as `.node-aws-lambda/<FunctionName>/`
or `.node-aws-lambda/bundle/` are disposable and can be deleted.

TypeScript Lambdas keep their source in `src/` and set package-local
`compilerOptions.rootDir` to `"."` so compiled output preserves handler paths
such as `src/index.handler`.

# Local execution

```bash
npm run execute;
```

What happens:

1.  The generated bundle is rebuilt.
2.  `.lambda/.env.local` (if present) is loaded into `process.env` — without
    overriding existing shell vars.
3.  The handler is imported from `.node-aws-lambda/generated/<FunctionName>/bundle/`
    using the `Handler` field from `.lambda/config.json`.
4.  `.lambda/test_data/event.json` and `.lambda/test_data/context.json` are
    passed as the two arguments.

# Environment variables overview

| File                      | Loaded where               | Pushed to AWS?                        |
| :------------------------ | :------------------------- | :------------------------------------ |
| `.env` (walk-up)          | CLI process                | No (AWS SDK reads from `process.env`) |
| `.lambda/.env.deployed`   | —                          | Yes — by `--do=deploy-variables` only |
| `.lambda/.env.local`      | `--do=execute` process     | No                                    |

# Destructive operation warning

⚠️ `--do=deploy-configuration` is destructive. Fields present in
`.lambda/config.json` overwrite the function's AWS state; fields absent are
left alone. `--do=deploy-variables` is also destructive — it replaces the
cloud function's `Environment.Variables` in full.

See [Migration notes](./MIGRATION.md) for upgrade steps from `0.0.2`.
