#	What's this?
A package to locally develop & test code meant to run as an AWS Lambda... and then easily deploy that code.

#	How do I begin?

ℹ️
>	Start by assuming you already have a project folder, did `npm init;`, & installed this npm package.
```bash
npm install --save-dev https://bitbucket.org/FactoryAidan/node-aws-lambda.git#v0.0.2;
```

###	1️⃣ Make a AWS Lambda using the AWS web-console
>	(_The Lambda has to exist before this module can make updates to it._)

###	2️⃣ Configuration Files:
1.  `npm run setup-local;`
1.  Put your __AWS IAM credentials__ & __AWS Region__ into `.env`.
1.  Put your Lambda Function Name into `.lambda/config.json`.

_Hint: More on configuration can be found in [./lambda/README.md](https://bitbucket.org/FactoryAidan/node-aws-lambda/src/master/src/Setup/Content/.lambda/README.md)_

###	3️⃣ Put things in your `package.json`

> Update `"scripts":` in your project's `package.json` with:
```json
{
	"type": "module",
	"scripts": {
		"deploy-code": "node-aws-lambda --do=deploy-code",
		"deploy-configuration": "node-aws-lambda --do=deploy-configuration",
		"deploy-everything": "node-aws-lambda --do=deploy-all",
		"execute": "node-aws-lambda --do=execute",
		"execute-verbose": "node-aws-lambda --do=execute --verbose",
		"setup-local": "node-aws-lambda --do=setup-local"
	}
}
```



#	Directory Structure

```bash
project/
├─ .lambda/
│	├─ test_data/
│	│	├─ context.json
│	│	└─ event.json
│	│
│	├─ .env 👀
│	├─ config.json 👀
│	└─ README.md
│
├─ src/
│	└─ index.js
│
├─ .env 👀
└─ package.json
```

>	These are created for you when you run `npm run setup-local;` \
>	ℹ️ The files denoted with eyes (👀) you will ___NEED___ to populate with values after they are created.

#	How do I deploy?

Deploy one of `code` or `configuration` (_to save deployment time_):

```bash
npm run deploy-code;
#  or
npm run deploy-configuration;
```

⚠️ Deploy both `code` & `configuration`:
```bash
npm run deploy-all;
```

#	How do I test locally?

```
npm run execute;
```
>	ℹ️ AWS Lambdas receive two arguments (_`event`_ & _`context`_). Your `src/index.js`'s handler function works the same way. \
>	You can populate test data in these for your local environment using the contents of:
>	-	`.lambda/test_data/context.json`
>	-	`.lambda/test_data/event.json`

#	Environment Variables

-	`.lambda/.env` values are deployed to the cloud. Both local & cloud executions of your Lambda consume these values.
-	`.env` is ___not___ for your Lambda's variables. Place here your local AWS credentials needed to interact between the CLI & the cloud.
	-	_i.e. `AWS_ACCESS_KEY_ID` & `AWS_SECRET_ACCESS_KEY`_

#	Things you should know

⚠️ Running `npm run deploy-configuration;` is ___destructive___.

>	Any properties ___defined___ in your `.lambda/config.json` will ___overwrite___ settings cloud. \
>	However, any property ___not___ defined in your `.lambda/config.json` will remain unchanged in the cloud 👍.

#	Unimportant Note(s)

1️⃣
>	Although usage could have been made easier if this NPM package were designed to be installed globally, I strongy believe a project's dependencies should be self-contained; things are supposed to '_have batteries included_'. \
>	Sorry to those that prefer global modules. \
>	 \
>	As a result of this philosophy 😨, you must manually add some `"scripts"` commands to your existing `package.json` (_outlined below_).

2️⃣
>	Still working on note #2...