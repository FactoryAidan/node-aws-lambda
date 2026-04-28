import { basename, dirname, join } from 'node:path';
import { homedir } from 'node:os';

import { resolvePackageDir } from '../Package/index.js';
import {
	doesPathExist,
	readFileAsText,
} from '../System/index.js';
import { ExpectedError } from '../Errors/index.js';


/**
 *	Required per-package tool config: `.node-aws-lambda/config.json`
 *	Schema (strict):
 *		{
 *			"build": {
 *				"command": "<shell command>"
 *			}
 *		}
 *
 *	Missing file, malformed JSON, or missing/empty `build.command` is a hard error.
 *
 *	@return {{ build: { command: string } }}
 */
export function loadNodeAwsLambdaConfig(){
	const configPath = join( resolvePackageDir(), '.node-aws-lambda', 'config.json' );

	if( !doesPathExist( configPath ) ){
		throw new ExpectedError(
			`node-aws-lambda requires a config file at: ${configPath}\n`
			+ `Create it with the shape:\n`
			+ `{ "build": { "command": "<shell command that populates .node-aws-lambda/bundle/>" } }`
		);
	}

	let parsed;
	try {
		parsed = JSON.parse( readFileAsText( configPath ) );
	}
	catch( error ){
		throw new ExpectedError( `Failed to parse ${configPath}: ${error.message}` );
	}

	const command = parsed?.build?.command;
	if( typeof command !== 'string' || command.trim() === '' ){
		throw new ExpectedError(
			`${configPath} must define a non-empty string at \`build.command\`.`
		);
	}

	return { build: { command } };
}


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
 *	Location of the per-Lambda bundle directory.
 *	`--do=build` populates this. `--do=deploy-code` / `--do=deploy-all`
 *	zip from here.
 *
 *	When the package lives inside a pnpm workspace the bundle is placed at
 *	`<workspaceRoot>/.node-aws-lambda/<basename(packageDir)>/`. Keeping the
 *	bundle *outside* the package's own source tree is the only reliable way
 *	to stop `pnpm deploy --filter . --prod <bundle>` from leaking a
 *	workspace-mirror ghost (`<pkg>/<workspace-relative-path>/<bundle-path>`)
 *	back into the source. See the comment in `Lambda.build()` for the
 *	full pnpm-deploy story.
 *
 *	When no workspace root is detected the bundle falls back to the legacy
 *	in-package location `<packageDir>/.node-aws-lambda/bundle/`. Single-package
 *	consumers don't trigger the workspace-mirror leak, so this remains safe.
 *
 *	No CLI override, no config field, no env-var.
 *
 *	@return {string}
 */
export function resolveBundleDir(){
	const packageDirectory = resolvePackageDir();
	const workspaceRoot    = resolveWorkspaceRoot( packageDirectory );

	if( workspaceRoot ){
		return join( workspaceRoot, '.node-aws-lambda', basename( packageDirectory ) );
	}

	return join( packageDirectory, '.node-aws-lambda', 'bundle' );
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
	loadNodeAwsLambdaConfig,
	loadAwsFunctionConfig,
	resolveDeployedEnvFile,
	resolveLocalEnvFile,
	resolveBundleDir,
	resolveWorkspaceRoot,
	resolveTestDataPaths,
	findNearestRootEnvFile,
};
