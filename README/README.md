# What's this?

A small tool to locally develop, test, and deploy code meant to run as an
AWS Lambda. Target a single Lambda, a pnpm / npm / yarn workspace of them,
plain JavaScript or TypeScript.

# Getting started

>   Assumes you already have a project folder, did `npm init;`, and installed
>   this package.

```bash
pnpm add --save-dev https://github.com/FactoryAidan/node-aws-lambda.git#v0.0.3;
```

```bash
npm install --save-dev https://github.com/FactoryAidan/node-aws-lambda.git#v0.0.3;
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
-   `.node-aws-lambda/config.json` — tool config. Must contain
    `{ "build": { "command": "<shell command>" } }`.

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
├─ .node-aws-lambda/
│   ├─ config.json                    👀 { build: { command: "..." } }
│   └─ bundle/                        (produced by build.command, zipped for deploy)
├─ src/
│   └─ index.js
└─ package.json
```

# How does deploy work?

`--do=build`, `--do=deploy-code`, and `--do=deploy-all` each run your
`build.command` in the package directory after wiping
`.node-aws-lambda/bundle/`. That command must leave a zippable tree in
`.node-aws-lambda/bundle/` (including a `node_modules/` for any production
dependencies). node-aws-lambda zips that tree and sends it to AWS.

`--do=deploy-configuration` sends `.lambda/config.json` (minus `Environment`)
to AWS. It does **not** build, and it does **not** touch
`Environment.Variables`.

`--do=deploy-variables` sends `.lambda/.env.deployed` values to AWS as
`Environment.Variables`. If the file is missing, the command hard-errors
instead of silently clearing production variables.

# `build.command` examples

The `build.command` is free-form shell. Below are starting templates for
common combinations. All of them end with a `.node-aws-lambda/bundle/`
directory that node-aws-lambda can zip and upload.

## JavaScript

### pnpm monorepo

```json
{
  "build": {
    "command": "pnpm deploy --filter . --prod .node-aws-lambda/bundle"
  }
}
```

`pnpm deploy --prod` materialises a self-contained tree (including real
`node_modules/`, not symlinks) at the target path. Suitable for zipping.

### npm (standalone or monorepo)

```json
{
  "build": {
    "command": "mkdir -p .node-aws-lambda/bundle && cp -R src package.json .node-aws-lambda/bundle/ && npm install --omit=dev --prefix .node-aws-lambda/bundle"
  }
}
```

### yarn (standalone or monorepo)

```json
{
  "build": {
    "command": "mkdir -p .node-aws-lambda/bundle && cp -R src package.json yarn.lock .node-aws-lambda/bundle/ && cd .node-aws-lambda/bundle && yarn install --production --frozen-lockfile"
  }
}
```

## TypeScript

Every TypeScript Lambda has its own `tsconfig.json` that extends a repo-root
`tsconfig.base.json` (see the monorepo docs), targeting `src/` as `rootDir`
and `.node-aws-lambda/bundle/` as `outDir`. The Lambda's `Handler` stays
`index.handler` because `tsc` emits `index.js` into the bundle.

### pnpm monorepo + TypeScript

```json
{
  "build": {
    "command": "pnpm deploy --filter . --prod .node-aws-lambda/bundle && pnpm exec tsc --project tsconfig.json"
  }
}
```

### npm + TypeScript

```json
{
  "build": {
    "command": "mkdir -p .node-aws-lambda/bundle && cp -R package.json .node-aws-lambda/bundle/ && npm install --omit=dev --prefix .node-aws-lambda/bundle && npx tsc --project tsconfig.json"
  }
}
```

### yarn + TypeScript

```json
{
  "build": {
    "command": "mkdir -p .node-aws-lambda/bundle && cp package.json yarn.lock .node-aws-lambda/bundle/ && (cd .node-aws-lambda/bundle && yarn install --production --frozen-lockfile) && yarn tsc --project tsconfig.json"
  }
}
```

# Local execution

```bash
npm run execute;
```

What happens:

1.  `build.command` runs (so you're executing the exact bundle you'd deploy).
2.  `.lambda/.env.local` (if present) is loaded into `process.env` — without
    overriding existing shell vars.
3.  The handler is imported from `.node-aws-lambda/bundle/` using the
    `Handler` field from `.lambda/config.json`.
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
