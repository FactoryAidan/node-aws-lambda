# Upgrade paths

Version-to-version upgrade steps, newest first. **Maintainer convention:** every
release that changes consumer-facing behavior adds a section here (what a
consuming project must change to move onto it) and a corresponding entry in
[`CHANGELOG.md`](./CHANGELOG.md) (what changed and why). This log starts at the
`0.0.4 → 0.0.5` upgrade; earlier entries below were reconstructed and may be
partial.

---

# Migration from `0.0.5` to `0.0.6`

Nothing to do. `0.0.6` is purely additive — existing files, scripts and
behaviour are unchanged.

To start managing the resource-based policy with it:

1.  Add the two scripts to `package.json`:
    ```json
    "deploy-policy":  "node-aws-lambda --do=deploy-policy",
    "compare-policy": "node-aws-lambda --do=compare-policy"
    ```
2.  Write `.lambda/policy.json` by hand. An empty array `[]` is valid and means
    "this function has no resource policy".
3.  See what a deploy would do, without doing it:
    ```bash
    node-aws-lambda --do=compare-policy
    ```
4.  Deploy when the diff looks right. Re-running `deploy-policy` with no changes
    is a verified no-op — no write, no snapshot.

⚠️ `deploy-policy` is **declarative**: it removes statements not present in
`.lambda/policy.json`, including any the AWS console added for you when wiring
up a trigger. Run `compare-policy` first and copy anything worth keeping into
the file. AWS's document is snapshotted verbatim to
`.lambda/policy.aws-snapshot-<unix>.json` before any destructive call, so a
mistake is recoverable — but looking first avoids the surprise entirely.

Note there is no `fetch-policy`. `.lambda/policy.json` is an input the tool
never writes to; cloud state is shown to you, never merged into your file.

# Migration from `0.0.4` to `0.0.5`

`0.0.5` fixes `workspace:*` local dependencies on modern pnpm. For most
consumers there is nothing to change — just upgrade. If you had worked around
the `0.0.4` breakage, undo those workarounds:

1.  **Use pnpm v10+.** Remove any `"packageManager": "pnpm@9.x"` pin you added to
    get workspace deps building; the tool now injects and hoists them itself.
2.  **Drop `--legacy` / `force-legacy-deploy`.** If you set
    `force-legacy-deploy=true` (or ran a legacy deploy) to get past
    `ERR_PNPM_DEPLOY_NONINJECTED_WORKSPACE`, remove it — it produces a symlinked
    layout Lambda cannot load. node-aws-lambda now passes
    `--config.inject-workspace-packages=true --config.node-linker=hoisted`
    itself.
3.  If you relied on the tool exporting `NPM_CONFIG_NODE_LINKER=hoisted` into
    your `build.command` environment, note it is no longer set (pnpm v11 ignored
    it anyway). Set it yourself if some other tooling needs it.

Verify with `npm run execute` (the handler should resolve its workspace deps) or
by inspecting `.node-aws-lambda/generated/<FunctionName>/bundle/node_modules/` —
workspace deps should be **real directories**, not symlinks.

# Migration from `0.0.3` to `0.0.4`

1.  Delete checked-in `.node-aws-lambda/config.json` files. Bundle generation is
    now owned by node-aws-lambda.
2.  Ignore generated artifacts:
    ```
    .node-aws-lambda/generated/
    ```
3.  Delete stale pre-v0.0.4 generated directories such as
    `.node-aws-lambda/<FunctionName>/` or `.node-aws-lambda/bundle/`; they are
    disposable build output.
4.  For TypeScript Lambdas, keep `Handler` pointed at the compiled source path
    such as `src/index.handler`, and set package-local `compilerOptions.rootDir`
    to `"."` so the `src/` path is preserved in the generated bundle.

# Migration from `0.0.2`

1.  Rename/split environment files:
    ```
    mv .lambda/.env .lambda/.env.deployed     # or delete if unused
    touch .lambda/.env.local                  # create if you need locals
    ```
2.  Delete any old `.node-aws-lambda/config.json`; it is no longer required.
3.  Remove any `Environment.Variables` from `.lambda/config.json`.
4.  Replace the deprecated `lambda.config.js` with `.lambda/config.json` if
    you were still on that layout.
5.  Update `package.json` scripts to the seven commands listed above.
6.  Delete any CLI flags like `--deploy-env-file`, `--lambda-env-file`,
    `--bundle-dir` from your scripts — they no longer exist.
