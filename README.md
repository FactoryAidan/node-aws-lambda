# What's this?
A package to locally develop & test code meant to run as an AWS Lambda... and then easily deploy that code.

### Unimportant Note
> Although usage can be made easier when a NPM package is installed globally, I personally hate when a project is not self-contained; things are supposed to '_have batteries included_'. Sorry if you think it's easier to bloat your machine with global modules.
As a result of this philosophy, you must manually add some `"scripts"` commands to your existing `package.json` (_outlined below_).

# How do I begin?

> Create a new project, initialize npm into it, & install this package.

```
mkdir your_new_project_folder;

cd your_new_project_folder;

npm init;

npm install https://FactoryAidan@bitbucket.org/FactoryAidan/aws-lambda.git;
```
> Put the following scripts in your project's `package.json`.
```
{
  "type": "module",
  "scripts": {
    "deploy": "node-aws-lambda --do=deploy",
    "deployCode": "node-aws-lambda --do=deployCode",
    "deployConfiguration": "node-aws-lambda --do=deployConfiguration",
    "execute": "node-aws-lambda --do=execute",
    "setupLocal": "node-aws-lambda --do=setupLocal"
  }
}
```
> Initialize an boiler-plate Lambda function
1.  `npm run setupLocal;`
1.  Put your **AWS IAM credentials** & target **AWS Region** into `.env`.
1.  Put your Lambda Function Name into `lambda.config.js`.

# How do I deploy?

Deploy both `code` & `configuraiton`:
```
npm run deploy;
```
Deploy one of them (_to save deployment time_):
```
npm run deployCode;
//  or
npm run deployConfiguration;
```

# How do I test locally?

```
npm run execute;
```

# Things you should know

Running `npm run deployConfiguration` is **desctructive**.
> It will **overwrite** anything in the cloud that you have defined in your `lambda.config.js`.
