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

## Generated artifacts

node-aws-lambda owns bundle generation from package metadata and `.lambda/config.json`.
Generated output lives under `.node-aws-lambda/generated/<FunctionName>/` and can
be deleted at any time.
