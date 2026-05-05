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
