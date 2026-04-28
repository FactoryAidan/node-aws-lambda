# Migration from `0.0.2`

1.  Rename/split environment files:
    ```
    mv .lambda/.env .lambda/.env.deployed     # or delete if unused
    touch .lambda/.env.local                  # create if you need locals
    ```
2.  Create `.node-aws-lambda/config.json`:
    ```json
    { "build": { "command": "<your build command>" } }
    ```
3.  Remove any `Environment.Variables` from `.lambda/config.json`.
4.  Replace the deprecated `lambda.config.js` with `.lambda/config.json` if
    you were still on that layout.
5.  Update `package.json` scripts to the seven commands listed above.
6.  Delete any CLI flags like `--deploy-env-file`, `--lambda-env-file`,
    `--bundle-dir` from your scripts — they no longer exist.
