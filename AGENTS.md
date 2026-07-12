# AGENTS.md

This repository's AI-agent instructions live in **[`CLAUDE.md`](CLAUDE.md)** —
read it first. It routes to:

- **Integrating this package into a project** → [`docs/INTEGRATION.md`](docs/INTEGRATION.md)
- **Debugging a project that uses it** → [`docs/TROUBLESHOOTING.md`](docs/TROUBLESHOOTING.md)
- **Working on this repository** → the architecture, invariants, and testing
  sections of [`CLAUDE.md`](CLAUDE.md).

TL;DR for consumers: it's a **devDependency**; requires **Node ≥ 24** and
**pnpm ≥ 10** (or npm); wire the `--do=*` scripts, add `.lambda/config.json`, and
run `--do=execute` to verify. Do **not** use `--legacy` deploys or pin an old
pnpm — see `CLAUDE.md`.
