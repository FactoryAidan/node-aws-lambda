# What's this?
A package to locally develop & test code meant to run as an AWS Lambda... and then easily deploy that code.

# How do I begin?

1.  Create an empty folder
1.  `npm init;`
1.  `npm install https://FactoryAidan@bitbucket.org/FactoryAidan/aws-lambda.git;
1.  Put the following scripts in your `package.json`.
```
{
  "type": "module",
  "scripts": {
    "deploy": "node-aws-lambda --do=deploy",
    "execute": "node-aws-lambda --do=execute",
    "setupLocal": "node-aws-lambda --do=setupLocal"
  }
}
```
5.  `npm run setupLocal;`
1.  Put your credentials into `.env`.
1.  Put your target AWS Region & Lambda Name into `.env`.

# How do I deploy?

`npm run deploy;`