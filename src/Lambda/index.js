import {
	LambdaClient,
	UpdateFunctionCodeCommand,
	UpdateFunctionConfigurationCommand,
	// GetFunctionCommand,
	waitUntilFunctionUpdated,
} from '@aws-sdk/client-lambda';
import FS from 'fs/promises';
import Paths from '../Helpers/Paths/index.js';
import Zip from '../Helpers/Zip/index.js';
import Env from './Env/index.js';
import SetupContent from '../SetupContent/index.js';
import 'dotenv/config';
import { Console } from 'console';

class Lambda {

	defaults	=	{
		ignore_patterns		:	[
			'.DS_Store',
			'.env',
			'.git',
			'node_modules',
			'local.',
		],
		lambda	:	{
		//	Related to Layer
			compatible_runtimes	:	['nodejs14.x'],
			layer_name			:	Paths.real_cwd.basename,
		//	Related to Function
			function_name		:	Paths.real_cwd.basename,
		},
		source_directory			:	Paths.real_cwd.relative,
	};

	constructor(){
		this.source_directory	=	process.env.AWS_LAMBDA_SOURCE_DIR || '.';
		this.function_name		=	process.env.AWS_LAMBDA_NAME || Paths.real_cwd.basename;
		this.ignore_patterns	=	process.env.AWS_LAMBDA_IGNORE_SOURCE_PATTERNS?.split(',') || this.defaults.ignore_patterns;
		this.client				=	this._getClient();
	}

	static from(){
		const instance = new Lambda();
		return instance;
	}

	_getClient(){

		const LambdaClientConfig = {
			// credentials			:	{},
			customUserAgent		:	'node-aws-lambda',
			// endpoint			:	'',
			// maxAttempts			:	0,
			// region				:	'',
			// requestHandler		:	,
			// retryStrategy		:	,
			// runtime				:	,
			// signer				:	,
			// signingEscapePath	:	,
			// systemClockOffset	:	0,
			// useDualstackEndpoint:	false,
			// useFipsEndpoint		:	false,
		};

		return new LambdaClient(LambdaClientConfig);

	}

	async deploy(){
		//
		console.log(`🚀 Deploying Function: '${this.function_name}'`);
		console.log(`📖 From source directory: '${this.source_directory}'`);
		console.log(`🙅 Without source patterns: '${this.ignore_patterns}'`);

		//	Zip
		const zip	=	Zip.from(
			this.source_directory,
			this.ignore_patterns,
		);

		//	Update configuration
		console.log('🚀', 'Updating function configuration');
		await this._updateFunctionConfiguration({
			FunctionName	:	this.function_name,
		});

		//	Middle-check: Check to make sure the function is updated and can receive another update.
		console.log("\t",'... waiting until function configuration is deployed','⏱');
		await this._waitUntilFunctionUpdated({
			FunctionName	:	this.function_name,
		});

		//	Update code
		console.log('🚀', 'Updating function code');
		await this._updateFunctionCode({
			FunctionName	:	this.function_name,
			ZipFile			:	zip.toBuffer(),
		});

		//	Middle-check: Check to make sure the function is updated and can receive another update.
		console.log("\t",'... waiting until function code is deployed','⏱');
		await this._waitUntilFunctionUpdated({
			FunctionName	:	this.function_name,
		});

	}//method

	/*
	*	@param	{Object}	params					The Object having the following properties
	*	@param	{String}	params.FunctionName		The file contents as a Buffer
	*	@param	{String}	params.S3Bucket			The name of the AWS S3 Bucket
	*	@param	{String}	params.S3Key			The mime-type of the file
	*	@return	{Promise}							Resolves with the response object when the update is complete.
	*/
	async _updateFunctionCode({
		FunctionName,
		ZipFile,
	}){

		const UpdateFunctionCodeCommandInput = {
			// Architectures	:	['x86_64'],
			// DryRun				:	false,
			FunctionName,
			// ImageUri			:	'',
			// Publish				:	false,
			// RevisionId			:	'',
			// S3Bucket			:	'',
			// S3Key				:	'',
			// S3ObjectVersion		:	'',
			ZipFile,	//	Uint8Array
		};

		const UpdateFunctionCodeCommandOutput = new UpdateFunctionCodeCommand(UpdateFunctionCodeCommandInput);

		return await this.client.send(UpdateFunctionCodeCommandOutput)
			.then(function(response){
				console.log("\t",`... UpdateFunctionCode result: ${response.$metadata.httpStatusCode}`);
				return response;
			})
			.catch(function(error){
				// console.error(error);
				throw new Error(error);
			})
		;

	}//method


	/*
	*	@param	{Object}	params							The Object having the following properties
	*	@param	{String}	params.FunctionName				The file contents as a Buffer
	*	@param	{Object}	params.Environment
	*	@param	{Object}	params.Environment.Variables	A Map of the environment variables as key:value
	*	@return	{Promise}									Resolves with the response object when the update is complete.
	*/
	async _updateFunctionConfiguration(){

		//	Get Environmental Variables from local file
		const env_variables	=	await Env.get();
		if( !env_variables )	return Promise.resolve();

		console.log("\t","... Updating Lambda's process.ENV with:")
		console.log(env_variables);

		const Environment	=	{
			Variables	:	env_variables,
		};

		const UpdateFunctionConfigurationCommandInput = {
			// DeadLetterConfig
			// Description
			Environment,
			// FileSystemConfigs
			FunctionName		:	this.function_name,
			// Handler
			// ImageConfig
			// KMSKeyArn
			// Layers
			// MemorySize
			// RevisionId
			// Role
			// Runtime
			// Timeout
			// TracingConfig
			// VpcConfig
		};

		const UpdateFunctionConfigurationCommandOutput = new UpdateFunctionConfigurationCommand(UpdateFunctionConfigurationCommandInput)

		return await this.client.send(UpdateFunctionConfigurationCommandOutput)
			.then(function(response){
				console.log("\t",`... UpdateFunctionConfiguration result: ${response.$metadata.httpStatusCode}`);
				// console.log(`Current function status: ${response.LastUpdateStatus}`);
				// console.log(response);
				return response;
			})
			.catch(function(error){
				// console.error(error);
				throw new Error(error);
			})
		;

	}//method

	/*
	*	@param	{Object}	params					The Object having the following properties
	*	@param	{String}	params.FunctionName		The file contents as a Buffer
	*	@param	{String}	params.S3Bucket			The name of the AWS S3 Bucket
	*	@param	{String}	params.S3Key			The mime-type of the file
	*	@return	{Promise}							Resolves with the response object when the update is complete.
	*/
	async _waitUntilFunctionUpdated({
		FunctionName,
	}){

		const GetFunctionConfigurationCommandInput = {
			FunctionName,
			// Qualifier	:	'',
		};

		const WaiterConfiguration = {
			// abortController	:	,	//	<AbortController>,
			// abortSignal		:	,	//	<AbortController["signal"]>
			client			:	this.client,
			// maxDelay			:	10,	//	Seconds
			// maxWaitTime		:	60,	//	Seconds
			// minDelay			:	1,	//	Seconds
		};

		return await waitUntilFunctionUpdated(WaiterConfiguration,GetFunctionConfigurationCommandInput)
			.then(function(response){
				console.log("\t",response.state==='SUCCESS'?'✅ ':'🚨 ',`waitUntilFunctionUpdated result: ${response.state}`);
				return response;
			})
			.catch(function(error){
				// console.error(error);
				throw new Error(error);
			})
		;

	}//method

	//	@param	handler {Function}	This is the main Lambda function. It is the handler you export from you Lambda's index.js .
	//	@param	event	{Object}	The event payload being fed into the Lambda function.
	//	@param	context	{Object}	The execition context being fed intot he Lambda function.
	//	@return 		{*}			Proxies the value returned from the handler.
	async execute(){
		const {handler} = await import(`${process.env.INIT_CWD}/index.js`);
		const event = JSON.parse(await FS.readFile(`${process.env.INIT_CWD}/local.event.json`));
		const context = JSON.parse(await FS.readFile(`${process.env.INIT_CWD}/local.context.json`));
		console.log('event',event);
		console.log('context',context);
		return await handler(event,context);
	}

	async setupLocal(){
		const promises = [];

		promises.push(this._writeFile('./.env',					SetupContent.dotEnv));
		promises.push(this._writeFile('./.env.lambda',			SetupContent.dotEnvLambda));
		promises.push(this._writeFile('./index.js',				SetupContent.indexJs));
		promises.push(this._writeFile('./local.event.json',		SetupContent.eventJson));
		promises.push(this._writeFile('./local.context.json',	SetupContent.contextJson));

		return Promise.all(promises);
	}

	async _writeFile(pathfilename,data){
		return FS.access(pathfilename).then(function(){
			console.log(`🙅 File Exists Already. Will not overwrite: ${pathfilename}`);
		},function(error){
			return FS.writeFile(pathfilename,data).then(function(){
				console.log(`✅ Created local file: ${pathfilename}`);
			});
		});
	}

};

export default Lambda.from();