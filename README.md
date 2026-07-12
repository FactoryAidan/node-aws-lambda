# @factoryaidan/node-aws-lambda

Local tooling for developing, testing, and deploying AWS Lambda functions
(JavaScript or TypeScript, standalone or in a pnpm workspace). Node ≥ 24.

## 🤖 Using this with an AI coding agent?

This package is documented for AI agents. Point your agent at **[`CLAUDE.md`](CLAUDE.md)**
(or [`AGENTS.md`](AGENTS.md)) — it explains exactly how to wire the package into a
project. Telling an agent *"use node-aws-lambda@v0.0.5 in this project"* and
letting it read `CLAUDE.md` → [`docs/INTEGRATION.md`](docs/INTEGRATION.md) is the
intended flow.

## Installation

```bash
# Pin a tagged version (recommended):
npm install --save-dev "git+https://github.com/FactoryAidan/node-aws-lambda.git#v0.0.5"
# or
pnpm add -D "git+https://github.com/FactoryAidan/node-aws-lambda.git#v0.0.5"
```

## Quick start

```bash
npx node-aws-lambda --do=setup-local   # scaffold .lambda/ + src/index.js
npm run execute                        # build the bundle and run the handler locally
```

Then wire the `--do=*` scripts and edit `.lambda/config.json` — full steps in
[`docs/INTEGRATION.md`](docs/INTEGRATION.md).

## Documentation

| Doc | Purpose |
| :-- | :-- |
| [`CLAUDE.md`](CLAUDE.md) / [`AGENTS.md`](AGENTS.md) | AI-agent entry point: integration quickstart, architecture, invariants. |
| [`docs/INTEGRATION.md`](docs/INTEGRATION.md) | Full guide to wiring this package into a project. |
| [`docs/TROUBLESHOOTING.md`](docs/TROUBLESHOOTING.md) | Symptom → cause → fix debugging playbook. |
| [`docs/TESTING.md`](docs/TESTING.md) | How to write test coverage (harness patterns, mocks, gaps). |
| [`docs/README.md`](docs/README.md) | Usage reference: layout, env-file semantics, deploy model. |
| [`docs/CHANGELOG.md`](docs/CHANGELOG.md) | Per-version changes. |
| [`docs/MIGRATION.md`](docs/MIGRATION.md) | Version-to-version upgrade steps. |
