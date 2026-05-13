import {
	GetFunctionConfigurationCommand,
	LambdaClient,
	UpdateFunctionCodeCommand,
	UpdateFunctionConfigurationCommand,
	waitUntilFunctionUpdated,
} from '@aws-sdk/client-lambda';
import FS from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import dotenv from 'dotenv';

import Zip from '../Helpers/Zip/index.js';
import {
	pruneDirectoryRecursively,
	removeSymlinksEscapingDirectory,
} from '../Helpers/Filesystem/index.js';
import { resolvePackageDir } from '../Helpers/Package/index.js';
import {
	loadAwsFunctionConfig,
	resolveBundleDir,
	resolveDepsDir,
	resolveDeployedEnvFile,
	resolveLocalEnvFile,
	resolveTestDataPaths,
	resolveWorkspaceRoot,
} from '../Helpers/Config/index.js';
import { detectPackageManager } from '../Helpers/PackageManager/index.js';
import {
	copyFile,
	copyPathRecursively,
	doesPathExist,
	ensureDirectoryExists,
	listDirectoryEntries,
	readFileAsText,
	renamePath,
	removeDirectoryRecursively,
	writeTextToFile,
} from '../Helpers/System/index.js';
import { ExpectedError } from '../Helpers/Errors/index.js';


class Lambda {

	//	Regex patterns tested against each directory entry's *basename* by
	//	`listRecursive()`. Matching a file skips it; matching a directory skips
	//	the whole subtree. Keep each pattern anchored (`^...$`) so we don't
	//	accidentally match unrelated substrings in user code.
	static defaultIgnorePatterns = [
		'^\\.DS_Store$',
		'^\\.env(\\..+)?$',           // .env, .env.local, .env.deployed, ...
		'^\\.git(ignore)?$',          // .git directory and .gitignore file
		'^\\.npmrc$',
		'^\\.lambda$',                // dev-only directory; not needed at runtime
		'^\\.node-aws-lambda$',       // tool-only directory; not needed at runtime
		'\\.md$',                      // README.md, CHANGELOG.md, etc.
		'^package-lock\\.json$',
	];

	/**
	 *	@param {Object} [options]
	 *	@param {{ send: Function }} [options.client] - Inject a mock LambdaClient for tests.
	 *	@param {Function} [options.waitUntilFunctionUpdated] - Inject a mock waiter for tests.
	 */
	constructor({ client, waitUntilFunctionUpdated: waiter } = {}){
		const extraPatterns = ( process.env.AWS_LAMBDA_IGNORE_SOURCE_PATTERNS ?? '' )
			.split( ',' )
			.filter( Boolean );

		this.packageDirectory      = resolvePackageDir();
		this.ignorePatterns        = [ ...Lambda.defaultIgnorePatterns, ...extraPatterns ];
		this.awsFunctionConfig     = loadAwsFunctionConfig();
		this.bundleDirectory       = resolveBundleDir( this.awsFunctionConfig.FunctionName );
		this.depsDirectory         = resolveDepsDir( this.awsFunctionConfig.FunctionName );
		this.packageManager        = null;
		this.client                = client ?? this.#createClient();
		this.waitUntilFunctionUpdated = waiter ?? waitUntilFunctionUpdated;
	}

	static from(){
		return new Lambda();
	}

	#createClient(){
		return new LambdaClient({
			customUserAgent: 'node-aws-lambda',
		});
	}


	/**
	 *	Produce a fresh generated bundle directory.
	 *
	 *	JavaScript Lambdas materialize directly into the final bundle.
	 *	TypeScript Lambdas compile into the final bundle and materialize
	 *	production dependencies into a sibling staging directory, then copy
	 *	only runtime dependency artifacts into the final bundle.
	 */
	async build(){
		console.log( `🔨 Cleaning and rebuilding: ${this.bundleDirectory}` );
		removeDirectoryRecursively( this.bundleDirectory );
		removeDirectoryRecursively( this.depsDirectory );

		if( this.#isTypeScriptPackage() ){
			this.#buildTypeScriptPackage();
		}
		else {
			this.#buildJavaScriptPackage();
		}

		this.#finalizeBundle();
	}


	#buildJavaScriptPackage(){
		const packageManager = this.#getPackageManager();
		console.log( `🔨 Building JavaScript Lambda with ${packageManager.name}` );

		if( packageManager.name === 'pnpm' ){
			packageManager.materializeProductionPackage(
				this.bundleDirectory,
				this.#buildEnvironmentVariables()
			);
			return;
		}

		this.#copyRuntimePackageFiles( this.packageDirectory, this.bundleDirectory );
		packageManager.materializeProductionPackage(
			this.bundleDirectory,
			this.#buildEnvironmentVariables()
		);
	}


	#buildTypeScriptPackage(){
		const packageManager = this.#getPackageManager();
		console.log( `🔨 Building TypeScript Lambda with ${packageManager.name}` );

		packageManager.compileTypeScript(
			this.bundleDirectory,
			this.#buildEnvironmentVariables()
		);

		if( packageManager.name === 'pnpm' ){
			packageManager.materializeProductionPackage(
				this.depsDirectory,
				this.#buildEnvironmentVariables()
			);
		}
		else {
			this.#copyRuntimePackageMetadata( this.packageDirectory, this.depsDirectory );
			packageManager.materializeProductionPackage(
				this.depsDirectory,
				this.#buildEnvironmentVariables()
			);
		}

		this.#copyRuntimeDependencyArtifacts( this.depsDirectory, this.bundleDirectory );
	}


	#finalizeBundle(){

		//	`pnpm deploy --prod <target>` places a self-referential symlink for
		//	the deployed package itself inside the bundle's virtual store
		//	(e.g. bundle/node_modules/.pnpm/node_modules/<pkg> -> ../../../../..),
		//	whose resolved target is the *source* package directory. The link
		//	is not needed at runtime — Lambda loads the handler directly from
		//	the bundle root — so strip it here.
		console.log( `🔗 Removing symlinks that escape the bundle directory` );
		removeSymlinksEscapingDirectory( this.bundleDirectory );

		//	Independent of the bundle's own self-referential symlink, pnpm
		//	deterministically stamps a workspace-relative mirror of the pnpm
		//	deploy target path back inside the source package. Remove any ghosts
		//	from both possible pnpm targets: the final bundle for JavaScript and
		//	the dependency staging directory for TypeScript.
		this.#removeWorkspaceMirrorGhost( this.bundleDirectory );
		this.#removeWorkspaceMirrorGhost( this.depsDirectory );

		//	Prune dev-only / tool-only files out of the bundle *on disk* so the
		//	directory mirrors exactly what will be zipped and deployed. Makes the
		//	bundle safely inspectable before deploy.
		console.log( `🧹 Pruning dev/tool-only files from bundle` );
		pruneDirectoryRecursively( this.bundleDirectory, this.ignorePatterns );
		this.#validateGeneratedBundle();
	}


	#isTypeScriptPackage(){
		return doesPathExist( join( this.packageDirectory, 'tsconfig.json' ) );
	}


	#getPackageManager(){
		this.packageManager ??= detectPackageManager( this.packageDirectory );
		return this.packageManager;
	}


	#buildEnvironmentVariables( extra = {} ){
		//	Force a hoisted, symlink-free node_modules/ in generated artifacts.
		//	pnpm's default symlinked layout works locally, but AWS Lambda's zip +
		//	runtime can't traverse the same path. Hoisted layout gives Lambda a
		//	plain node_modules/ tree.
		return {
			...process.env,
			NPM_CONFIG_NODE_LINKER:     'hoisted',
			NODE_AWS_LAMBDA_BUNDLE_DIR: this.bundleDirectory,
			NODE_AWS_LAMBDA_DEPS_DIR:   this.depsDirectory,
			...extra,
		};
	}


	#copyRuntimePackageMetadata( sourceDirectory, targetDirectory ){
		ensureDirectoryExists( targetDirectory );

		for( const filename of [ 'package.json', 'package-lock.json' ] ){
			const source = join( sourceDirectory, filename );
			if( doesPathExist( source ) ){
				copyFile( source, join( targetDirectory, filename ) );
			}
		}
	}


	#copyRuntimeDependencyArtifacts( sourceDirectory, targetDirectory ){
		this.#copyRuntimePackageMetadata( sourceDirectory, targetDirectory );

		const sourceNodeModules = join( sourceDirectory, 'node_modules' );
		if( doesPathExist( sourceNodeModules ) ){
			copyPathRecursively( sourceNodeModules, join( targetDirectory, 'node_modules' ) );
		}
	}


	#copyRuntimePackageFiles( sourceDirectory, targetDirectory ){
		ensureDirectoryExists( targetDirectory );

		const entriesToSkip = new Set([
			'.git',
			'.lambda',
			'.node-aws-lambda',
			'node_modules',
		]);

		const entries = listDirectoryEntries( sourceDirectory );
		for( const entry of entries ){
			if( entriesToSkip.has( entry ) ) continue;
			copyPathRecursively( join( sourceDirectory, entry ), join( targetDirectory, entry ) );
		}
	}


	#validateGeneratedBundle(){
		const { pathToFile, exportName } = this.#getLambdaHandlerFromConfig();
		const handlerPath = join( this.bundleDirectory, pathToFile );

		if( !doesPathExist( handlerPath ) ){
			throw new ExpectedError(
				`Generated bundle is missing configured handler file.\n`
				+ `FunctionName: ${this.awsFunctionConfig.FunctionName}\n`
				+ `Handler: ${this.awsFunctionConfig.Handler}\n`
				+ `Expected file: ${handlerPath}\n`
				+ `If this is a TypeScript Lambda, make sure tsconfig.json preserves the handler path in outDir.`
			);
		}

		if( !exportName ){
			throw new ExpectedError(
				`Invalid Lambda Handler '${this.awsFunctionConfig.Handler}'.\n`
				+ `Expected the format '<path>.<exportName>', for example 'src/index.handler'.`
			);
		}
	}


	/**
	 *	Remove the workspace-mirror ghost that `pnpm deploy --prod <target>`
	 *	leaves at `<packageDir>/<workspace-relative-target-path>/`. The path
	 *	is deterministic: it's exactly the target dir's workspace-relative
	 *	form, mirrored back inside the package's source dir. Containing only
	 *	an empty `node_modules/.bin/` of broken symlinks, it's never useful.
	 *
	 *	Skipped when:
	 *		-	The package isn't inside a pnpm workspace (no leak class applies).
	 *		-	The generated target already lives at that package-relative path.
	 *			Removing it would delete the actual generated artifact.
	 *		-	No ghost path exists (clean build, nothing to do).
	 */
	#removeWorkspaceMirrorGhost( targetDirectory ){
		const workspaceRoot = resolveWorkspaceRoot( this.packageDirectory );
		if( !workspaceRoot )	return;

		const workspaceRelativeTargetPath = relative( workspaceRoot, targetDirectory );
		if( !workspaceRelativeTargetPath || workspaceRelativeTargetPath.startsWith( '..' ) )	return;

		const ghostPath = join( this.packageDirectory, workspaceRelativeTargetPath );
		if( ghostPath === targetDirectory )	return;	//	don't delete the real generated directory
		if( !doesPathExist( ghostPath ) )	return;

		console.log( `🧽 Removing pnpm workspace-mirror ghost: ${ghostPath}` );
		removeDirectoryRecursively( ghostPath );
	}


	/**
	 *	Build, then push both code and (non-variables) configuration.
	 */
	async deployAll(){
		console.log( `🚀 Deploying Function: '${this.awsFunctionConfig.FunctionName}'` );
		await this.build();
		await this.#deployConfigurationWithoutBuild();
		await this.#deployCodeWithoutBuild();
	}


	/**
	 *	Build, then push only the code (zip from bundle dir).
	 */
	async deployCode(){
		await this.build();
		await this.#deployCodeWithoutBuild();
	}


	/**
	 *	Push only the function configuration. Does NOT build. Does NOT touch
	 *	`Environment.Variables`. The payload sent to AWS has its `Environment`
	 *	key stripped entirely as a belt-and-suspenders safety measure (the
	 *	config loader also refuses to load a `.lambda/config.json` containing
	 *	`Environment.Variables`).
	 */
	async deployConfiguration(){
		await this.#deployConfigurationWithoutBuild();
	}


	/**
	 *	Push ONLY `Environment.Variables` to AWS, sourced from
	 *	`.lambda/.env.deployed`. Hard errors if that file is missing.
	 *	Never builds. Never touches any other part of the function configuration.
	 */
	async deployVariables(){
		const deployedEnvFilePath	= resolveDeployedEnvFile();

		if( !doesPathExist( deployedEnvFilePath ) ){
			throw new ExpectedError(
				`--do=deploy-variables requires ${deployedEnvFilePath} to exist.\n`
				+ `Refusing to clear or modify cloud Environment.Variables without an explicit file.\n`
				+ `Create the file (use .lambda/.env.deployed.example as a starting point) and try again.`
			);
		}

		const parsedVariables = dotenv.parse( readFileAsText( deployedEnvFilePath ) );

		console.log( "\t", `... Uploading ${Object.keys(parsedVariables).length} Environment.Variables to AWS Lambda.` );

		const command  = new UpdateFunctionConfigurationCommand({
			FunctionName: this.awsFunctionConfig.FunctionName,
			Environment:  { Variables: parsedVariables },
		});
		const response = await this.client.send( command );
		console.log( "\t", `... UpdateFunctionConfiguration result: ${response.$metadata.httpStatusCode}` );

		console.log( "\t", '... waiting until AWS Lambda confirms the Environment.Variables update.', '⏱' );
		return this.#waitUntilFunctionUpdated({ FunctionName: this.awsFunctionConfig.FunctionName });
	}


	/**
	 *	Fetch ONLY `Environment.Variables` from AWS and overwrite
	 *	`.lambda/.env.deployed`. Any existing file is first renamed to a
	 *	timestamped backup so local edits are not silently destroyed.
	 */
	async fetchVariables(){
		const functionName			= this.awsFunctionConfig.FunctionName;
		const deployedEnvFilePath	= resolveDeployedEnvFile();
		const command				= new GetFunctionConfigurationCommand({ FunctionName: functionName });

		console.log( "\t", `... Fetching Environment.Variables from AWS Lambda '${functionName}'.` );
		const response	= await this.client.send( command );
		const variables	= response.Environment?.Variables ?? {};

		ensureDirectoryExists( dirname( deployedEnvFilePath ) );

		if( doesPathExist( deployedEnvFilePath ) ){
			const backupPath = `${deployedEnvFilePath}.backup-${Math.floor( Date.now() / 1000 )}`;
			renamePath( deployedEnvFilePath, backupPath );
			console.log( "\t", `... Existing .env.deployed backed up to ${backupPath}` );
		}

		writeTextToFile(
			deployedEnvFilePath,
			this.#formatFetchedVariablesFile({
				fetchedAt: new Date(),
				functionName,
				variables,
			})
		);

		console.log( "\t", `... Wrote ${Object.keys(variables).length} Environment.Variables to ${deployedEnvFilePath}` );
		return response;
	}


	#formatFetchedVariablesFile({ fetchedAt, functionName, variables }){
		const lines = [
			`# Lambda FunctionName: ${functionName}`,
			`# FetchedAtUTC: ${fetchedAt.toISOString()}`,
			'',
		];

		for( const key of Object.keys( variables ).sort() ){
			lines.push( `${key}='${String( variables[key] ).replaceAll( "'", "\\'" )}'` );
		}

		return `${lines.join( '\n' )}\n`;
	}


	async #deployCodeWithoutBuild(){
		const zip = Zip.from( this.bundleDirectory, this.ignorePatterns );

		console.log( '🚀', 'Uploading function code' );
		await this.#updateFunctionCode({
			FunctionName: this.awsFunctionConfig.FunctionName,
			ZipFile:      zip.toBuffer(),
		});

		console.log( "\t", '... waiting until AWS Lambda confirms code is deployed', '⏱' );
		return this.#waitUntilFunctionUpdated({ FunctionName: this.awsFunctionConfig.FunctionName });
	}


	async #deployConfigurationWithoutBuild(){
		console.log( '🚀', 'Uploading function configuration (Environment.Variables excluded)' );
		await this.#updateFunctionConfiguration();

		console.log( "\t", '... waiting until AWS Lambda confirms configuration is deployed', '⏱' );
		return this.#waitUntilFunctionUpdated({ FunctionName: this.awsFunctionConfig.FunctionName });
	}


	async #updateFunctionCode({ FunctionName, ZipFile }){
		const command  = new UpdateFunctionCodeCommand({ FunctionName, ZipFile });
		const response = await this.client.send( command );
		console.log( "\t", `... UpdateFunctionCode result: ${response.$metadata.httpStatusCode}` );
		return response;
	}


	async #updateFunctionConfiguration(){
		//	Defense-in-depth: even though loadAwsFunctionConfig() strips
		//	`Environment` entirely, we re-strip here so ANY new call site that
		//	constructs a payload still can't leak Environment.Variables.
		const payload = { ...this.awsFunctionConfig };
		delete payload.Environment;

		console.log( "\t", "... Updating Lambda configuration with:" );
		console.log( payload );

		const command  = new UpdateFunctionConfigurationCommand( payload );
		const response = await this.client.send( command );
		console.log( "\t", `... UpdateFunctionConfiguration result: ${response.$metadata.httpStatusCode}` );
		return response;
	}


	async #waitUntilFunctionUpdated({ FunctionName }){
		const response = await this.waitUntilFunctionUpdated(
			{ client: this.client },
			{ FunctionName }
		);
		console.log(
			"\t",
			response.state === 'SUCCESS' ? '✅ ' : '🚨 ',
			`waitUntilFunctionUpdated result: ${response.state}`
		);
		return response;
	}


	/**
	 *	Build the bundle, optionally load `.lambda/.env.local` into process.env,
	 *	then import the handler from the built bundle and invoke it against
	 *	`.lambda/test_data/event.json` + `.lambda/test_data/context.json`.
	 */
	async execute({ verbose = false } = {}){
		await this.build();

		const localEnvFilePath = resolveLocalEnvFile();
		if( doesPathExist( localEnvFilePath ) ){
			dotenv.config({ path: localEnvFilePath, override: false, quiet: true });
		}

		const { pathToFile, exportName } = this.#getLambdaHandlerFromConfig();
		const handlerModulePath = `${this.bundleDirectory}/${pathToFile}`;
		const handlerExports    = await import( handlerModulePath );
		const handler           = handlerExports[ exportName ];

		const { eventPath, contextPath } = resolveTestDataPaths();

		if( !doesPathExist( eventPath ) ){
			throw new ExpectedError( `execute requires a test event at: ${eventPath}` );
		}
		if( !doesPathExist( contextPath ) ){
			throw new ExpectedError( `execute requires a test context at: ${contextPath}` );
		}

		const event   = JSON.parse( await FS.readFile( eventPath ) );
		const context = JSON.parse( await FS.readFile( contextPath ) );

		if( verbose ){
			console.log( 'With:' );
			console.log( "\t", 'event', event );
			console.log( "\t", 'context', context );
		}

		return await handler( event, context );
	}


	#getLambdaHandlerFromConfig(){
		const handler = this.awsFunctionConfig.Handler;
		const separatorIndex = handler.lastIndexOf( '.' );
		const pathToFile = separatorIndex === -1 ? handler : handler.slice( 0, separatorIndex );
		const exportName = separatorIndex === -1 ? '' : handler.slice( separatorIndex + 1 );

		return {
			pathToFile: `${pathToFile}.js`,
			exportName,
		};
	}

}


export default Lambda;
