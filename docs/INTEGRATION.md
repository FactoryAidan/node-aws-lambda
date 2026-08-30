# Integration guide — wiring `node-aws-lambda@v0.0.6` into a project

> **Audience: an AI agent (or engineer) adding this package to a project.** This
> is a mechanical, decision-by-decision guide. Follow it top to bottom. It assumes
> the AWS Lambda function already exists in the AWS console (the tool *updates*
> functions; it does not create them).

## 0. Decide the shape of the integration

Answer these first — they determine every later step:

| Question | If yes | If no |
| :-- | :-- | :-- |
| Is the Lambda inside a **pnpm workspace/monorepo**? | Follow [§4 pnpm workspace](#4-pnpm-workspace). **Requires pnpm ≥ 10.** | Standalone package. |
| Does it depend on **local `workspace:*` packages**? | The pnpm-workspace path is mandatory; the flags in §4 make them bundle. | Any supported manager works. |
| Standalone and using **npm**? | Follow [§5 npm standalone](#5-npm-standalone). | — |
| Written in **TypeScript**? | Also read [§6 TypeScript](#6-typescript). | — |

**Hard requirements for every shape:** Node ≥ 24, ESM (`"type": "module"` in the
Lambda package), and the AWS function already created.

---

## 1. Install (as a devDependency, in the Lambda package)

Pin the version tag explicitly:

```bash
# pnpm
pnpm add -D "git+https://github.com/FactoryAidan/node-aws-lambda.git#v0.0.5"

# npm
npm install --save-dev "git+https://github.com/FactoryAidan/node-aws-lambda.git#v0.0.5"
```

In a pnpm monorepo, prefer a catalog entry so every Lambda shares one pinned
version:

```yaml
# pnpm-workspace.yaml
catalog:
  '@factoryaidan/node-aws-lambda': 'git+https://github.com/FactoryAidan/node-aws-lambda.git#v0.0.5'
```
```jsonc
// each Lambda package.json
{ "devDependencies": { "@factoryaidan/node-aws-lambda": "catalog:" } }
```

## 2. Scaffold the per-Lambda files

From inside the Lambda package directory:

```bash
npx node-aws-lambda --do=setup-local
```

Creates (never overwriting existing files):

```
<lambda-package>/
├─ .lambda/
│  ├─ config.json                 # AWS function config (edit this)
│  ├─ .env.deployed.example       # rename to .env.deployed for cloud vars
│  ├─ .env.local.example          # rename to .env.local for local-run vars
│  ├─ README.md
│  └─ test_data/
│     ├─ event.json               # 1st arg to the handler on --do=execute
│     └─ context.json             # 2nd arg
├─ .env.example                   # AWS credential template (usually put the real one at repo root)
└─ src/index.js                   # starter handler
```

## 3. Wire scripts + config

Add to the Lambda package's `package.json`:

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
    "deploy-policy":        "node-aws-lambda --do=deploy-policy",
    "fetch-variables":      "node-aws-lambda --do=fetch-variables",
    "compare-policy":       "node-aws-lambda --do=compare-policy",
    "setup-local":          "node-aws-lambda --do=setup-local"
  }
}
```

Edit `.lambda/config.json` — it is an AWS
[`UpdateFunctionConfigurationCommandInput`](https://docs.aws.amazon.com/AWSJavaScriptSDK/v3/latest/clients/client-lambda/interfaces/updatefunctionconfigurationcommandinput.html)
payload:

```jsonc
{
  "FunctionName": "my-actual-aws-function-name",  // REQUIRED, must exist in AWS
  "Handler":      "src/index.handler",            // "<path-without-.js>.<exportName>"
  "Runtime":      "nodejs24.x",
  "MemorySize":   128,
  "Timeout":      3
}
```

> ⛔ **Never put `Environment.Variables` in `config.json`.** It is a hard
> load-time error. Cloud env vars live in `.lambda/.env.deployed` and are pushed
> only by `--do=deploy-variables`.

Set up credentials + env files:

| File | Purpose | Pushed to AWS? |
| :-- | :-- | :-- |
| `.env` (at repo root; tool walks up from the package to find it) | Deploy-time AWS IAM creds → `process.env` for the SDK | No |
| `.lambda/.env.deployed` | Cloud `Environment.Variables` | Yes — `--do=deploy-variables` only |
| `.lambda/.env.local` | Loaded into `process.env` for `--do=execute` | No |

Minimum root `.env`:
```dotenv
AWS_ACCESS_KEY_ID=...
AWS_SECRET_ACCESS_KEY=...
AWS_REGION=us-east-2
# AWS_SESSION_TOKEN=...   # only for short-lived creds
```
A project `.env` is optional — you can instead keep credentials and region in the
machine-level `~/.aws/credentials` / `~/.aws/config` files (or `AWS_PROFILE`, an
IAM role, SSO — any source in the AWS SDK default chain). **Region and credentials
resolve independently**; a missing region surfaces first as `Error: Region is
missing`, which you can fix with `AWS_REGION` in `.env` or `region = <r>` in
`~/.aws/config`. Full reference: the **AWS credentials & region** section of
[`README.md`](README.md#aws-credentials--region).

Add to `.gitignore`:
```gitignore
.node-aws-lambda/generated/
.env*
```

---

## 4. pnpm workspace

**Use pnpm ≥ 10.** node-aws-lambda passes
`--config.inject-workspace-packages=true --config.node-linker=hoisted` to its
internal `pnpm deploy`, so local `workspace:*` dependencies (and their transitive
workspace deps) materialize into the bundle as real, hoisted, symlink-free files.

**You do NOT need to set** `inject-workspace-packages` or `node-linker` in your
`pnpm-workspace.yaml`/`.npmrc` — the tool passes them per-command.

**You DO need** workspace hygiene so pnpm never walks the tool's generated build
output (self-referential virtual-store symlinks there can send pnpm/IDE/`find`
into `ENAMETOOLONG` recursion). Add the excludes:

```yaml
# pnpm-workspace.yaml
packages:
  - 'src/functions/**'      # wherever your Lambdas live
  - 'packages/*'            # shared workspace packages
  - '!**/.node-aws-lambda/**'
  - '!**/node_modules/**'
```

Declare local deps normally:

```jsonc
// a Lambda's package.json
{ "dependencies": { "@myscope/shared": "workspace:*" } }
```

Shared packages should expose runtime files explicitly so `pnpm deploy` packs the
right tree:

```jsonc
// packages/shared/package.json
{
  "name": "@myscope/shared",
  "type": "module",
  "main": "src/index.js",
  "exports": { ".": "./src/index.js" },
  "files": ["src"]
}
```

**Anti-patterns — do not do these** (they are exactly what `v0.0.5` removed):
- ❌ Pinning `"packageManager": "pnpm@9.x"` to dodge the deploy gate.
- ❌ `--legacy` / `force-legacy-deploy` / `pnpm deploy --legacy` — emits a
  symlinked `.pnpm` layout Lambda cannot load.

---

## 5. npm standalone

A standalone package with a `package-lock.json` uses `npm install --omit=dev`
into the generated bundle. Nothing special is required; just install the tool,
scaffold, wire scripts, and set config as in §§1–3. npm has no `workspace:*`
concept, so the pnpm workspace notes don't apply.

---

## 6. TypeScript

- TypeScript is detected by a **package-local `tsconfig.json`**.
- Keep source in `src/` and point `Handler` at the compiled path (e.g.
  `src/index.handler`).
- Set `compilerOptions.rootDir` to `"."` so the `src/` prefix is preserved in the
  compiled output and the handler path still resolves:

```jsonc
// tsconfig.json
{
  "compilerOptions": { "rootDir": ".", "outDir": "..." , "module": "NodeNext" },
  "include": ["src/**/*"]
}
```

- Declare `typescript` in the Lambda's `devDependencies`. The tool compiles into
  the bundle, stages production deps in `.node-aws-lambda/generated/<fn>/deps/`,
  and copies runtime artifacts into the final bundle.

---

## 7. Verify before deploying

Always confirm the bundle locally first — this catches 90% of misconfigurations
without touching AWS:

```bash
npm run execute
```

`--do=execute` builds the bundle, loads `.lambda/.env.local`, imports the handler,
and runs it against `.lambda/test_data/{event,context}.json`. If it prints a
return value, the bundle (including workspace deps) resolves.

For a workspace integration, also eyeball the materialized tree:

```bash
npm run build
ls -la .node-aws-lambda/generated/<FunctionName>/bundle/node_modules/@myscope/
#   real directories  → correct
#   symlinks / missing → wrong pnpm version or a legacy/pin workaround is active
```

When it works, deploy:

```bash
npm run deploy-all          # config (minus env vars) + code
# then, deliberately, if you have cloud env vars:
npm run deploy-variables    # pushes .lambda/.env.deployed
```

---

## 8. Common pitfalls (quick table)

| Symptom | Cause | Fix |
| :-- | :-- | :-- |
| `ERR_PNPM_DEPLOY_NONINJECTED_WORKSPACE` | pnpm ≥ 10 without the inject flags | Upgrade to node-aws-lambda ≥ 0.0.5 (it passes the flags); ensure pnpm ≥ 10. |
| `removed broken symlink … @scope/x` then `Cannot find package '@scope/x'` | Legacy/symlinked deploy layout | Remove `--legacy`/`force-legacy-deploy` and any `pnpm@9` pin. |
| Handler works on `execute` but fails cold-start in AWS | Non-hoisted `node_modules` shipped | Upgrade to ≥ 0.0.5; verify `bundle/node_modules/<dep>` are real dirs. |
| `must not define Environment.Variables` | `Environment.Variables` in `config.json` | Move them to `.lambda/.env.deployed`; push with `--do=deploy-variables`. |
| `Error: Region is missing` | No region set (fails before credentials; no CLI hint) | `AWS_REGION` in `.env`, or `region = <r>` in `~/.aws/config`. |
| Credentials error | No `.env` found / bad creds | Put creds in a repo-root `.env` or `~/.aws/credentials`, or set `AWS_PROFILE`. Re-run with `--verbose`. |
| `pnpm` walks forever / `ENAMETOOLONG` | Missing workspace excludes | Add `!**/.node-aws-lambda/**` and `!**/node_modules/**` to `packages:`. |

Deeper diagnosis: [`TROUBLESHOOTING.md`](TROUBLESHOOTING.md).
