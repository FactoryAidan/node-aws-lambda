import { dirname, join } from 'node:path';
import { homedir } from 'node:os';

import { resolvePackageDir } from '../Package/index.js';
import {
	doesPathExist,
	readFileAsText,
} from '../System/index.js';
import { ExpectedError } from '../Errors/index.js';


/**
 *	Required per-package AWS config: `.lambda/config.json`
 *	Must conform to AWS `UpdateFunctionConfigurationCommandInput` schema.
 *	`Environment.Variables` is explicitly forbidden here - those belong in
 *	`.lambda/.env.deployed` and are only pushed by `--do=deploy-variables`.
 *
 *	Returns the parsed config with `Environment` stripped entirely (defense in
 *	depth; the UpdateFunctionConfiguration payload builder also strips it).
 *
 *	@return {Object}
 */
export function loadAwsFunctionConfig(){
	const configPath = join( resolvePackageDir(), '.lambda', 'config.json' );

	if( !doesPathExist( configPath ) ){
		throw new ExpectedError(
			`node-aws-lambda requires an AWS function config at: ${configPath}\n`
			+ `This file must conform to AWS's UpdateFunctionConfigurationCommandInput shape.`
		);
	}

	let parsed;
	try {
		parsed = JSON.parse( readFileAsText( configPath ) );
	}
	catch( error ){
		throw new ExpectedError( `Failed to parse ${configPath}: ${error.message}` );
	}

	if( parsed?.Environment?.Variables !== undefined ){
		throw new ExpectedError(
			`${configPath} must not define \`Environment.Variables\`.\n`
			+ `Move those values to .lambda/.env.deployed and push them with \`node-aws-lambda --do=deploy-variables\`.`
		);
	}

	if( typeof parsed?.FunctionName !== 'string' || parsed.FunctionName.trim() === '' ){
		throw new ExpectedError(
			`${configPath} must define a non-empty string at \`FunctionName\`.`
		);
	}

	//	Strip Environment entirely. AWS's Environment object only carries
	//	Variables in write-mode, so removing it avoids any chance of a latent
	//	field surviving into an UpdateFunctionConfiguration payload.
	const { Environment, ...safe } = parsed;
	return safe;
}


/**
 *	Hardcoded location of the per-Lambda deployed env file.
 *	Read by `--do=deploy-variables` and pushed to AWS as `Environment.Variables`.
 *	No CLI override, no env-var override, no legacy fallback.
 *
 *	@return {string}
 */
export function resolveDeployedEnvFile(){
	return join( resolvePackageDir(), '.lambda', '.env.deployed' );
}


/**
 *	Hardcoded location of the per-Lambda local env file.
 *	Loaded into `process.env` by `--do=execute` before the handler is imported.
 *	No CLI override, no env-var override, no legacy fallback.
 *
 *	@return {string}
 */
export function resolveLocalEnvFile(){
	return join( resolvePackageDir(), '.lambda', '.env.local' );
}


/**
 *	Hardcoded location of the per-Lambda resource-based policy file.
 *	Read by `--do=deploy-policy` and `--do=compare-policy`. Never written to
 *	by the tool - it is an input only.
 *	No CLI override, no env-var override, no legacy fallback.
 *
 *	@return {string}
 */
export function resolvePolicyFile(){
	return join( resolvePackageDir(), '.lambda', 'policy.json' );
}


/**
 *	Location of the per-Lambda generated directory.
 *
 *	Generated output is always namespaced by AWS FunctionName so package
 *	directory names can drift without changing deploy artifact locations.
 *
 *	@param {string} functionName
 *	@return {string}
 */
export function resolveGeneratedDir( functionName ){
	const packageDirectory = resolvePackageDir();
	const workspaceRoot    = resolveWorkspaceRoot( packageDirectory );
	const generatedRoot    = workspaceRoot ?? packageDirectory;
	return join( generatedRoot, '.node-aws-lambda', 'generated', sanitizeGeneratedDirectoryName( functionName ) );
}


/**
 *	Convert AWS Lambda FunctionName values into a single safe path segment.
 *	Simple function names are preserved; ARNs / partial ARNs are flattened.
 *
 *	@param {string} functionName
 *	@return {string}
 */
export function sanitizeGeneratedDirectoryName( functionName ){
	if( typeof functionName !== 'string' || functionName.trim() === '' ){
		throw new ExpectedError( '`FunctionName` must be a non-empty string.' );
	}

	const sanitized = functionName
		.trim()
		.replace( /[^a-zA-Z0-9._-]+/g, '_' )
		.replace( /^_+|_+$/g, '' );

	if( sanitized === '' ){
		throw new ExpectedError(
			`FunctionName '${functionName}' cannot be converted into a safe generated directory name.`
		);
	}

	return sanitized;
}


/**
 *	Location of the per-Lambda bundle directory.
 *	`--do=build` populates this. `--do=deploy-code` / `--do=deploy-all`
 *	zip from here.
 *
 *	@param {string} functionName
 *	@return {string}
 */
export function resolveBundleDir( functionName ){
	return join( resolveGeneratedDir( functionName ), 'bundle' );
}

/**
 *	Location of the per-Lambda production dependency staging directory.
 *
 *	@param {string} functionName
 *	@return {string}
 */
export function resolveDepsDir( functionName ){
	return join( resolveGeneratedDir( functionName ), 'deps' );
}


/**
 *	Walk up from `startDir` looking for the nearest directory that contains
 *	a `pnpm-workspace.yaml` file. Stops at `$HOME` (exclusive) and the
 *	filesystem root. Returns `null` when no workspace root is found.
 *
 *	@param {string} [startDir]
 *	@return {string|null}
 */
export function resolveWorkspaceRoot( startDir = resolvePackageDir() ){
	const home = homedir();
	let dir = startDir;
	while( dir && dir !== dirname( dir ) ){
		if( doesPathExist( join( dir, 'pnpm-workspace.yaml' ) ) )	return dir;
		if( dir === home )	return null;
		dir = dirname( dir );
	}
	return null;
}


/**
 *	Hardcoded paths for the test-data files consumed by `--do=execute`.
 *	No CLI overrides, no legacy fallback to flat `test.event.json`.
 *
 *	@return {{ eventPath: string, contextPath: string }}
 */
export function resolveTestDataPaths(){
	const packageDirectory = resolvePackageDir();
	return {
		eventPath:   join( packageDirectory, '.lambda', 'test_data', 'event.json' ),
		contextPath: join( packageDirectory, '.lambda', 'test_data', 'context.json' ),
	};
}


/**
 *	Walk up from `startDir` looking for the nearest `.env` file. Stops at
 *	`$HOME` (exclusive) and the filesystem root.
 *
 *	Used by the CLI entry point to load deploy-time AWS IAM credentials from
 *	the project's root `.env`. Silent when no file is found - the AWS SDK's
 *	default credential provider chain will then resolve creds (IAM role, SSO,
 *	shell env vars, `~/.aws/credentials`, etc.).
 *
 *	@param {string} [startDir]
 *	@return {string|null}
 */
export function findNearestRootEnvFile( startDir = resolvePackageDir() ){
	const home = homedir();
	let dir = startDir;
	while( dir && dir !== dirname( dir ) ){
		const candidate = join( dir, '.env' );
		if( doesPathExist( candidate ) )	return candidate;
		if( dir === home )	return null;
		dir = dirname( dir );
	}
	return null;
}


export default {
	loadAwsFunctionConfig,
	resolveDeployedEnvFile,
	resolveLocalEnvFile,
	resolveGeneratedDir,
	sanitizeGeneratedDirectoryName,
	resolveBundleDir,
	resolveDepsDir,
	resolveWorkspaceRoot,
	resolvePolicyFile,
	resolveTestDataPaths,
	findNearestRootEnvFile,
};
