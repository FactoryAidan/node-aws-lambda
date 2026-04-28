# `.lambda/` directory

This directory holds AWS-schema-adjacent configuration for a single Lambda function.

## Files

-   `config.json` &mdash; AWS `UpdateFunctionConfigurationCommandInput` payload.
    Must **not** contain `Environment.Variables`. node-aws-lambda will refuse
    to load a `config.json` that defines it.
-   `.env.deployed` &mdash; key/value pairs pushed to the cloud function's
    `Environment.Variables` **only** by `node-aws-lambda --do=deploy-variables`.
    Never touched by `--do=deploy-all`, `--do=deploy-code`, or
    `--do=deploy-configuration`.
-   `.env.local` &mdash; loaded into `process.env` by `--do=execute` only.
    Never pushed to AWS.
-   `test_data/event.json`, `test_data/context.json` &mdash; arguments #1 and #2
    passed to your handler during `--do=execute`.

## Tool configuration

The build command lives in a sibling file at `../.node-aws-lambda/config.json`
so `.lambda/config.json` can strictly conform to AWS's
[`UpdateFunctionConfigurationCommandInput`](https://docs.aws.amazon.com/AWSJavaScriptSDK/v3/latest/clients/client-lambda/interfaces/updatefunctionconfigurationcommandinput.html) schema.
