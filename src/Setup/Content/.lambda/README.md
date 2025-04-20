_Hint: You can read more in this npm package's main [README.md](https://bitbucket.org/FactoryAidan/node-aws-lambda/src/master/README/README.md#directory-structure)_

# Configuration

Contens of your `config.json` is intended to match the ___object schema___ of AWS's [`UpdateFunctionConfigurationCommandInput`](https://docs.aws.amazon.com/AWSJavaScriptSDK/v3/latest/Package/-aws-sdk-client-lambda/Interface/UpdateFunctionConfigurationCommandInput/):

```javascript
UpdateFunctionConfigurationCommandInput {
	// DeadLetterConfig
	// Description
	Environment:    {
		// Variables:  {},	//	DO NOT ASSIGN VARIABLES HERE! Use `.lambda/.env` instead. Populate it just like you would a normal `.env`.
	},
	// FileSystemConfigs
	FunctionName		:	'test_internet_subnet',
	Handler				:	'src/index.handler',		//	{Filename}.{Export} that will handle
	// ImageConfig
	// KMSKeyArn
	// Layers
	MemorySize       :   128
	// RevisionId
	// Role
	Runtime				:	'nodejs22.x',
	Timeout             :   3
	// TracingConfig
	// VpcConfig
}
```

#### Reference(s):
AWS - Lambda Client - [`UpdateFunctionConfigurationCommandInput`](https://docs.aws.amazon.com/AWSJavaScriptSDK/v3/latest/clients/client-lambda/interfaces/updatefunctionconfigurationcommandinput.html)

# Environment Variables

Define your Environment Variables within your project's `.lambda/.env` file.

>    ⚠️ Do not attempt to defined your Environment Variables in `.lambda/config.json` .