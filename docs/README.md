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
    "deploy-policy":        "node-aws-lambda --do=deploy-policy",
    "compare-policy":       "node-aws-lambda --do=compare-policy",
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
│   ├─ policy.json                    👀 Resource-based policy; --do=deploy-policy ONLY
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
| `.lambda/policy.json`     | —                          | Yes — by `--do=deploy-policy` only    |

# AWS credentials & region

To call the AWS Lambda API, `node-aws-lambda` needs **both credentials and a
region**. They are resolved **independently** (you may supply them from different
places) through the standard AWS SDK for JavaScript v3 provider chain. Two common
setups — pick either, or mix them:

**A. Project `.env` (walk-up).** The CLI loads the nearest `.env` (walking up from
the package dir to `$HOME`) into `process.env` before hitting AWS. Put everything
there:

```dotenv
AWS_ACCESS_KEY_ID=...
AWS_SECRET_ACCESS_KEY=...
AWS_REGION=us-west-2
# AWS_SESSION_TOKEN=...   # only for short-lived credentials
```

**B. Shared `~/.aws/` files (no project `.env` needed).** The SDK reads your
machine-level AWS config directly, so credentials and region can live outside the
project entirely:

```ini
# ~/.aws/config
[default]
region = us-west-2
output = json
```
```ini
# ~/.aws/credentials
[default]
aws_access_key_id = ...
aws_secret_access_key = ...
```

Use a named profile with `export AWS_PROFILE=<name>` (its region goes under
`[profile <name>]` in `~/.aws/config`). An IAM role, SSO, or any other SDK
credential source works too. Env vars (including those loaded from `.env`) take
precedence over the shared files.

## Two errors you may hit — in this order

Region and credentials fail **separately**, and **region fails first**:

| Error | Meaning | Fix |
| :-- | :-- | :-- |
| `Error: Region is missing` | No region resolved anywhere. The CLI prints this one **bare** — it has no built-in hint. | Set a region in ONE place: `AWS_REGION=<r>` in `.env`; `region = <r>` under `[default]` / `[profile <name>]` in `~/.aws/config`; or export `AWS_REGION` / `AWS_DEFAULT_REGION`. |
| `CredentialsProviderError: Could not load credentials from any providers` | Region is fine, but no usable credentials. The CLI **does** print a hint for this. | Provide credentials via `.env`, `~/.aws/credentials`, `AWS_PROFILE`, an IAM role, or SSO. Re-run with `--verbose`. |

# Resource-based policy

`.lambda/policy.json` declares who is allowed to invoke this function — an
EventBridge rule, an S3 bucket, another account. It is **not** part of
`.lambda/config.json`: AWS manages resource policies through a separate API
family (`AddPermission` / `RemovePermission` / `GetPolicy`), not through
`UpdateFunctionConfiguration`. Putting a policy key in `config.json` would be
silently dropped, so it is rejected outright.

The file is a JSON array of statements. Each is an
[`AddPermissionRequest`](https://docs.aws.amazon.com/AWSJavaScriptSDK/v3/latest/client/lambda/command/AddPermissionCommand/)
minus the fields you do not author. This is a real, deployed example:

```json
[
	{
		"FunctionName": "${FunctionName}",
		"StatementId": "AllowEventBridgeRuleInvoke",
		"Action": "lambda:InvokeFunction",
		"Principal": "events.amazonaws.com",
		"SourceArn": "arn:aws:events:${Region}:${AccountId}:rule/*"
	}
]
```

## Interpolation variables

> ⚠️ `${Region}`, `${AccountId}` and friends are **node-aws-lambda's own
> tokens — not an AWS feature.** AWS never sees them. They are substituted
> locally, before any API call, from the ARN of the function you are actually
> deploying to. That is why a `policy.json` can be committed without pinning an
> account id, and why it stays correct if you move accounts or regions.

Before every `--do=deploy-policy` and `--do=compare-policy`, the live function's
ARN is fetched with `GetFunctionConfiguration` and split into:

| Variable          | Example                              | Source                |
| :---------------- | :----------------------------------- | :-------------------- |
| `${FunctionName}` | `Gabriel__AWSVPNEndpointAssociation` | `.lambda/config.json` |
| `${Region}`       | `us-west-1`                          | Live ARN              |
| `${AccountId}`    | `443647657211`                       | Live ARN              |

That is the complete list. There is deliberately no `${Partition}` — its value
`aws` is a three-character string that appears inside unrelated text such as
`events.amazonaws.com` — and no `${FunctionArn}`, because `SourceArn` describes
whatever is *calling* the function, never the function itself.

Because they come from the deployed function rather than a config file, they
cannot drift from reality. An unrecognised token (say a typo'd `${AccountID}`)
is a hard error, never a literal passed through to AWS.

`${FunctionName}` is accepted in the file purely so a human reading it can see
what is going on. It must be exactly `"${FunctionName}"` — a literal name there
is rejected, because `.lambda/config.json` is the single source of truth for it.

Interpolation is **one-way**. There is no reverse: nothing infers which literals
in a live AWS policy "were" variables, and **no operation ever writes to
`policy.json`.** That file is yours alone. Comparison happens on interpolated
literals — what would actually be sent, measured against what AWS actually
holds.

## `deploy-policy` and `compare-policy`

| `--do`           | Touches the cloud | Touches `policy.json` |
| :--------------- | :---------------- | :-------------------- |
| `compare-policy` | No (reads only)   | **Never**             |
| `deploy-policy`  | Yes               | **Never**             |

`deploy-policy` is **declarative**: AWS is made to match the file exactly,
including removing statements the file does not list. Three things make that
safe:

1.	AWS's policy document is snapshotted **verbatim** to
	`.lambda/policy.aws-snapshot-<unix>.json` before any destructive call, so a
	statement the console added behind your back is never simply lost. It is
	stored in AWS's own shape rather than converted — a faithful record beats a
	lossy one — and is named so it cannot be mistaken for a deployable input.
	Skipped when the function has no policy yet; there is nothing to lose.
2.	The full diff is printed before anything is sent.
3.	When the live policy already matches, **nothing is written and no snapshot
	is taken.** That is a safety property, not an optimisation: Lambda has no
	`PutPolicy`, so changing a statement means `RemovePermission` followed by
	`AddPermission`, with a brief window where the permission does not exist.
	Identical deploys never open that window.

`compare-policy` runs exactly the same comparison and then stops. Use it to see
what a deploy would do, and to read statements the AWS console added on your
behalf before a declarative deploy prunes them — copy anything worth keeping
into `policy.json` by hand.

# Destructive operation warning

⚠️ `--do=deploy-configuration` is destructive. Fields present in
`.lambda/config.json` overwrite the function's AWS state; fields absent are
left alone. `--do=deploy-variables` is also destructive — it replaces the
cloud function's `Environment.Variables` in full. `--do=deploy-policy` is
destructive in the same spirit — it prunes resource-policy statements absent
from `.lambda/policy.json` — but always snapshots the live policy first.

See [Migration notes](./MIGRATION.md) for upgrade steps from `0.0.2`.
