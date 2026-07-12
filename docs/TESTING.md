# Testing guide — how to write coverage for `node-aws-lambda`

> **Audience: an AI agent (or engineer) adding or extending test coverage.** This
> documents the test harness patterns so a future contributor can write a correct
> test without reverse-engineering the existing ones. Read
> [§6 known coverage gaps](#6-known-coverage-gaps--what-to-write-next) to see
> where new tests are most valuable.

## 0. Run the suite

```bash
npm test        # == node --test tests/*.test.js
```

Node's built-in runner. No config, no framework. Every file under `tests/` ending
in `.test.js` is a suite.

## 1. Philosophy — hermetic, no real AWS or package manager

Tests must not hit the network, the real AWS API, or a real `pnpm`/`npm`. They
achieve this three ways, which you will combine:

1. **A temp "package directory"** built in `os.tmpdir()` with only the files the
   test needs (`.lambda/config.json`, `src/index.js`, a lockfile, etc.).
2. **`LAMBDA_PACKAGE_DIR`** pointed at that temp dir so the tool resolves it as
   *the* package under test.
3. **Injected mocks** for the AWS SDK client, and **fake `npm`/`pnpm` binaries on
   `PATH`** for anything that shells out.

> ⚠️ **Always `realpathSync( mkdtempSync(...) )`.** On macOS `/var` is a symlink to
> `/private/var`; the tool resolves real paths, so fixtures must too or path
> assertions mismatch.

## 2. The central hook — `LAMBDA_PACKAGE_DIR`

`resolvePackageDir()` ([`src/Helpers/Package/index.js`](../src/Helpers/Package/index.js))
decides which package the tool operates on. Its precedence (highest first):

1. `process.env.LAMBDA_PACKAGE_DIR`  ← **tests set this**
2. `dirname(process.env.npm_package_json)`
3. walk up from `process.cwd()` to the nearest `package.json`
4. `process.env.INIT_CWD` (last-resort fallback)

So every Lambda-level test does:

```js
process.env.LAMBDA_PACKAGE_DIR = tempPackageDir;   // then import/construct the tool
```

Because `Lambda`'s constructor reads config at construction time, set
`LAMBDA_PACKAGE_DIR` **before** `new Lambda()` / before dynamically importing a
module whose top level reads config. Suites that test path resolution itself
(`package-resolver.test.js`) manipulate `npm_package_json` / `INIT_CWD` / `cwd`
directly and `delete` these keys between cases — mirror that if you touch them.

## 3. Fixtures

Shared builders live in [`tests/_helpers.js`](../tests/_helpers.js):

| Helper | Writes |
| :-- | :-- |
| `createTemporaryPackageDirectory()` | temp dir + `package.json` |
| `writeAwsFunctionConfig(dir, cfg)` | `.lambda/config.json` |
| `writeDeployedEnvFile(dir, str)` / `writeLocalEnvFile(dir, str)` | `.lambda/.env.deployed` / `.env.local` |
| `writeTestData(dir, { event, context })` | `.lambda/test_data/{event,context}.json` |
| `installFakePackageDirectoryEnvironment(dir)` | sets `LAMBDA_PACKAGE_DIR` |

Several suites instead inline their own `makePackageDirectory({...})` when they
need TS/lockfile variants (see `lambda-deploy.test.js`). Either is fine; prefer
`_helpers.js` for new config/env tests.

## 4. Mocking the AWS SDK

`Lambda`'s constructor accepts injected collaborators — no real `LambdaClient` is
ever created in tests:

```js
const capturedCommands = [];
const client = { send: async (command) => { capturedCommands.push(command);
                 return { $metadata: { httpStatusCode: 200 } }; } };
const lambda = new Lambda({ client, waitUntilFunctionUpdated: async () => ({ state: 'SUCCESS' }) });
```

Assert on what the tool *sent* to AWS:

```js
assert.equal(capturedCommands[0].constructor.name, 'UpdateFunctionCodeCommand');
assert.equal('Environment' in capturedCommands[0].input, false);   // e.g. the env-stripping invariant
```

To simulate a cloud response (for `fetch-variables`), return it from `send`:
`{ Environment: { Variables: { KEY: 'value' } } }`.

## 5. Faking `pnpm` / `npm` — two patterns

`installFakeBinaryOnPath(name, script)` (in `package-manager.test.js`) writes a
fake executable + a `.cmd` shim to a temp dir, prepends it to `PATH`, and returns
a `restorePath()` you must call in `finally`. Choose the script by what you're
testing:

### Pattern A — assert the *command* the tool runs (arg capture)

Use `fakeNodeBinaryScript()`: a Node fake driven by env vars the test sets.

| Env var (test sets) | Fake binary does |
| :-- | :-- |
| `NAL_ARGS_FILE` | writes `JSON.stringify(process.argv.slice(2))` there |
| `NAL_CWD_FILE` | writes `process.cwd()` there |
| `NAL_ENV_FILE` | writes `process.env.NPM_CONFIG_NODE_LINKER` there (generic env-capture example) |
| `NAL_EXIT_CODE` | `process.exit(Number(...))` — simulate a failing command |
| `NAL_WRITE_PACKAGE_JSON` !== `"false"` | writes a `package.json` into the last argv (the target dir) |

This is how the pnpm-deploy-flags test works — it asserts the exact args array:

```js
const args = JSON.parse(readFileSync(argsFile, 'utf8'));
assert.ok(args.includes('--config.inject-workspace-packages=true'));
assert.ok(args.indexOf('--config.node-linker=hoisted') < args.indexOf('deploy'));
```

### Pattern B — assert the *bundle* the build produces (tree materialization)

Use a shell fake (`installFakeNpmOnPath()` in `bundle-prune.test.js` /
`lambda-deploy.test.js`) that actually creates a `node_modules/` tree in the
`--prefix`/target so `Lambda.build()` yields a realistic bundle to inspect:

```js
await lambda.build();
const bundle = join(pkg, '.node-aws-lambda', 'generated', 'test-fn', 'bundle');
assert.equal(existsSync(join(bundle, 'node_modules/foo/index.js')), true);
assert.equal(existsSync(join(bundle, '.env')), false);   // pruned
```

The shell fake handles `install` (materialize deps) and `exec` (tsc → `--outDir`).
Extend its `case` blocks if you need it to fabricate more.

## 6. Assertion recipes (quick reference)

| You want to prove… | Do this |
| :-- | :-- |
| the tool runs the right pnpm/npm args | Pattern A + `NAL_ARGS_FILE`, assert the array |
| the tool runs from the right cwd | Pattern A + `NAL_CWD_FILE` |
| the bundle contains/omits files | Pattern B, `existsSync` on `…/generated/<fn>/bundle/…` |
| a `--do` op does / doesn't build | `existsSync` on the bundle dir after the op |
| the right AWS command + payload was sent | mock `client`, inspect `capturedCommands[i].constructor.name` / `.input` |
| a config/usage error is raised | `assert.throws` / `assert.rejects` with a message regex |
| the zip excludes dev/tool files | `Zip.from(dir, Lambda.defaultIgnorePatterns).getEntries()` |
| symlink handling (prune/escape) | build a symlinked tree with `symlinkSync`, call the Filesystem helper, assert with `lstatSync` |

## 7. Worked example — a complete new test

Say you add a behavior "`build()` writes a `.deployed-at` marker into the bundle."
A full hermetic test:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function installFakeNpmOnPath(){
  const bin = realpathSync(mkdtempSync(join(tmpdir(), 'fake-npm-')));
  writeFileSync(join(bin, 'npm'), [
    '#!/bin/sh', 'set -eu',
    'if [ "$1" = "install" ]; then',
    '  prefix=""; while [ "$#" -gt 0 ]; do [ "$1" = "--prefix" ] && { shift; prefix="$1"; }; shift || true; done',
    '  mkdir -p "$prefix/node_modules/foo"; echo "module.exports=1;" > "$prefix/node_modules/foo/index.js"; exit 0',
    'fi', 'exit 1',
  ].join('\n'));
  chmodSync(join(bin, 'npm'), 0o755);
  process.env.PATH = `${bin}:${process.env.PATH}`;
}

test('build() writes a .deployed-at marker', async () => {
  installFakeNpmOnPath();
  const pkg = realpathSync(mkdtempSync(join(tmpdir(), 'nal-e2e-')));
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: 'fixture', type: 'module' }));
  writeFileSync(join(pkg, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3 }));
  mkdirSync(join(pkg, 'src'), { recursive: true });
  writeFileSync(join(pkg, 'src', 'index.js'), 'export const handler = async () => {};');
  mkdirSync(join(pkg, '.lambda'), { recursive: true });
  writeFileSync(join(pkg, '.lambda', 'config.json'),
    JSON.stringify({ FunctionName: 'test-fn', Handler: 'src/index.handler', Runtime: 'nodejs24.x' }));

  process.env.LAMBDA_PACKAGE_DIR = pkg;                       // (1) the central hook
  const { default: Lambda } = await import('../src/Lambda/index.js');  // (2) import AFTER setting it
  const lambda = new Lambda({                                 // (3) inject mocks — never real AWS
    client: { send: async () => ({ $metadata: { httpStatusCode: 200 } }) },
    waitUntilFunctionUpdated: async () => ({ state: 'SUCCESS' }),
  });

  await lambda.build();
  const bundle = join(pkg, '.node-aws-lambda', 'generated', 'test-fn', 'bundle');
  assert.equal(existsSync(join(bundle, '.deployed-at')), true);
});
```

## 8. Known coverage gaps — what to write next

Prioritized, with the facts you'll need. The **verified pnpm behavior** referenced
below is documented in [`CLAUDE.md`](../CLAUDE.md#pnpm-requirements-read-this-before-a-monorepo-integration)
and was confirmed empirically on pnpm 11.12.0 during the v0.0.5 work.

1. ✅ **Real-pnpm workspace integration test — DONE.** Implemented in
   [`tests/pnpm-workspace-integration.test.js`](../tests/pnpm-workspace-integration.test.js):
   it builds an `app → @scope/lib → @scope/two` workspace, runs the real
   `Lambda.build()`, and asserts the direct + transitive deps are real
   directories, the bundle is symlink-free, and the handler runs. It **skips**
   (never fails) unless a real pnpm ≥ 10 is on PATH and `pnpm install` completes,
   so the suite stays hermetic by default. It is a worked reference for any other
   real-`pnpm` test: pnpm-version gating, `t.after` cleanup + env restore,
   `pathToFileURL` for the built-handler import, and `execFileSync` timeouts.
2. **`copyPathRecursively` verbatim-symlink behavior.** Unit-test that a relative
   symlink survives the copy after the source is deleted (regression guard for the
   staging→bundle copy). Model it on the symlink tests in `bundle-prune.test.js`.
3. **`--verbose` vs quiet error UX** and the credential hint (`src/Cli/index.js`) —
   currently untested.
4. **npm standalone build** produces a resolvable tree (Pattern B, `--omit=dev`).

Add each new test to the file whose name matches its concern (see the test map in
[`CLAUDE.md`](../CLAUDE.md#testing--debugging)); create a new `*.test.js` only for a
genuinely new concern.
