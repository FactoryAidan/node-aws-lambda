import {
	LambdaClient,
	UpdateFunctionCodeCommand,
	UpdateFunctionConfigurationCommand,
	waitUntilFunctionUpdated,
} from '@aws-sdk/client-lambda';
import FS from 'node:fs/promises';
import { join, relative } from 'node:path';
import dotenv from 'dotenv';

import Zip from '../Helpers/Zip/index.js';
import {
	pruneDirectoryRecursively,
	removeSymlinksEscapingDirectory,
} from '../Helpers/Filesystem/index.js';
import { resolvePackageDir } from '../Helpers/Package/index.js';
import {
	loadAwsFunctionConfig,
	loadNodeAwsLambdaConfig,
	resolveBundleDir,
	resolveDeployedEnvFile,
	resolveLocalEnvFile,
	resolveTestDataPaths,
	resolveWorkspaceRoot,
} from '../Helpers/Config/index.js';
import {
	doesPathExist,
	executeShellCommand,
	readFileAsText,
	removeDirectoryRecursively,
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
		this.bundleDirectory       = resolveBundleDir();
		this.awsFunctionConfig     = loadAwsFunctionConfig();
		this.nodeAwsLambdaConfig   = loadNodeAwsLambdaConfig();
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
	 *	Produce a fresh bundle directory by:
	 *		1.	Deleting the existing bundle directory (if any).
	 *		2.	Running the user-authored `build.command` from `.node-aws-lambda/config.json`
	 *			in `packageDir` with inherited stdio.
	 *
	 *	The command is fully owned by the user - node-aws-lambda has no opinion
	 *	about pnpm / npm / tsc / esbuild / etc. It just runs whatever is declared.
	 *
	 *	Environment variables exported into the build command:
	 *		-	`NODE_AWS_LAMBDA_BUNDLE_DIR` - absolute path to the resolved
	 *			bundle directory. Author your command against this so the tool
	 *			stays in control of where the bundle lands. Example:
	 *				`pnpm deploy --filter . --prod "$NODE_AWS_LAMBDA_BUNDLE_DIR"`
	 *		-	`NPM_CONFIG_NODE_LINKER=hoisted` - see comment below.
	 */
	async build(){
		console.log( `🔨 Cleaning and rebuilding: ${this.bundleDirectory}` );
		removeDirectoryRecursively( this.bundleDirectory );

		console.log( `🔨 Running build.command: ${this.nodeAwsLambdaConfig.build.command}` );
		executeShellCommand( this.nodeAwsLambdaConfig.build.command, {
			workingDirectory: this.packageDirectory,
			//	Force a hoisted, symlink-free node_modules/ in the bundle. pnpm's
			//	default (symlinked) layout works locally — Node follows real-path
			//	from the caller into the virtual store — but AWS Lambda's zip +
			//	runtime can't traverse the same path. Transitive deps like
			//	@smithy/config-resolver that only live under .pnpm/ become
			//	unreachable once the zip flattens the direct-dep symlinks.
			//	Hoisted layout sidesteps the issue entirely: every package ends
			//	up at bundle/node_modules/<pkg>/ with no .pnpm/ store.
			//
			//	Merge order: parent env first, then our overrides, so we win
			//	against an ambient NPM_CONFIG_NODE_LINKER. A user can still
			//	override per-Lambda by prefixing their build.command with
			//	`NPM_CONFIG_NODE_LINKER=... ` because shell-inline env is
			//	applied to the spawned pnpm process *after* the env we pass in.
			environmentVariables: {
				...process.env,
				NPM_CONFIG_NODE_LINKER:      'hoisted',
				NODE_AWS_LAMBDA_BUNDLE_DIR:  this.bundleDirectory,
			},
		});

		//	`pnpm deploy --prod <bundle>` places a self-referential symlink for
		//	the deployed package itself inside the bundle's virtual store
		//	(e.g. bundle/node_modules/.pnpm/node_modules/<pkg> -> ../../../../..),
		//	whose resolved target is the *source* package directory. The link
		//	is not needed at runtime — Lambda loads the handler directly from
		//	the bundle root — so strip it here.
		console.log( `🔗 Removing symlinks that escape the bundle directory` );
		removeSymlinksEscapingDirectory( this.bundleDirectory );

		//	Independent of the bundle's own self-referential symlink, pnpm
		//	deterministically stamps a workspace-relative mirror of the
		//	bundle path back inside the source package. Whatever the bundle's
		//	workspace-relative path is (`<repoRoot>/.node-aws-lambda/<name>`
		//	or, in the legacy in-package layout, `<pkg>/.node-aws-lambda/bundle`),
		//	pnpm produces an empty `<packageDir>/<that-same-relative-path>/`
		//	containing only a populated `node_modules/.bin/` of broken symlinks.
		//	The bundle itself is unaffected, but this debris pollutes `git
		//	status`, can confuse later directory walkers, and serves no purpose
		//	at any stage. Remove it here.
		this.#removeWorkspaceMirrorGhost();

		//	Prune dev-only / tool-only files out of the bundle *on disk* so the
		//	directory mirrors exactly what will be zipped and deployed. Makes the
		//	bundle safely inspectable before deploy.
		console.log( `🧹 Pruning dev/tool-only files from bundle` );
		pruneDirectoryRecursively( this.bundleDirectory, this.ignorePatterns );
	}


	/**
	 *	Remove the workspace-mirror ghost that `pnpm deploy --prod <bundle>`
	 *	leaves at `<packageDir>/<workspace-relative-bundle-path>/`. The path
	 *	is deterministic: it's exactly the bundle dir's workspace-relative
	 *	form, mirrored back inside the package's source dir. Containing only
	 *	an empty `node_modules/.bin/` of broken symlinks, it's never useful.
	 *
	 *	Skipped when:
	 *		-	The package isn't inside a pnpm workspace (no leak class
	 *			applies; the legacy in-package bundle layout is in use).
	 *		-	The bundle dir IS at its workspace-relative location inside
	 *			the package (legacy `<pkg>/.node-aws-lambda/bundle/` layout
	 *			when the package happens to also be the workspace root).
	 *			Removing it would delete the actual bundle.
	 *		-	No ghost path exists (clean build, nothing to do).
	 */
	#removeWorkspaceMirrorGhost(){
		const workspaceRoot = resolveWorkspaceRoot( this.packageDirectory );
		if( !workspaceRoot )	return;

		const workspaceRelativeBundlePath = relative( workspaceRoot, this.bundleDirectory );
		if( !workspaceRelativeBundlePath || workspaceRelativeBundlePath.startsWith( '..' ) )	return;

		const ghostPath = join( this.packageDirectory, workspaceRelativeBundlePath );
		if( ghostPath === this.bundleDirectory )	return;	//	don't delete the real bundle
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
		const deployedEnvFilePath = resolveDeployedEnvFile();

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
		const [ pathToFile, exportName ] = this.awsFunctionConfig.Handler.split( '.' );
		return {
			pathToFile: `${pathToFile}.js`,
			exportName,
		};
	}

}


export default Lambda;
