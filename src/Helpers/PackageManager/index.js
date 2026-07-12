import { join, relative, sep } from 'node:path';

import { ExpectedError } from '../Errors/index.js';
import { resolveWorkspaceRoot } from '../Config/index.js';
import {
	doesPathExist,
	copyPathRecursively,
	createTemporaryDirectory,
	executeCommand,
	readFileAsText,
	removeDirectoryRecursively,
} from '../System/index.js';


export function detectPackageManager( packageDirectory ){
	if(
		doesPathExist( join( packageDirectory, 'pnpm-lock.yaml' ) )
		|| resolveWorkspaceRoot( packageDirectory )
	){
		return new PnpmPackageManager( packageDirectory );
	}

	if( doesPathExist( join( packageDirectory, 'package-lock.json' ) ) ){
		return new NpmPackageManager( packageDirectory );
	}

	throw new ExpectedError(
		`Unable to detect package manager for ${packageDirectory}.\n`
		+ `Expected a pnpm workspace / pnpm-lock.yaml or package-lock.json.`
	);
}


class PackageManager {
	constructor( packageDirectory ){
		this.packageDirectory = packageDirectory;
	}

	runCommand({
		action,
		command,
		args = [],
		targetDirectory,
		environmentVariables,
		typeScript = false,
		workingDirectory = this.packageDirectory,
	}){
		console.log( `📦 ${action} with ${this.name} -> ${targetDirectory}` );

		try {
			executeCommand( command, args, {
				workingDirectory,
				environmentVariables,
			});
		}
		catch( error ){
			const commandDescription = formatCommandForMessage( command, args );

			if( typeScript ){
				throw new ExpectedError(
					`TypeScript compilation failed for ${this.packageDirectory}.\n`
					+ `Make sure this Lambda declares \`typescript\` in devDependencies and that \`tsconfig.json\` is valid.\n`
					+ `Package manager: ${this.name}\n`
					+ `Target: ${targetDirectory}\n`
					+ `Command: ${commandDescription}\n`
					+ `Original error: ${error.message}`
				);
			}

			throw new ExpectedError(
				`${action} failed for ${this.packageDirectory}.\n`
				+ `Package manager: ${this.name}\n`
				+ `Target: ${targetDirectory}\n`
				+ `Command: ${commandDescription}\n`
				+ `Original error: ${error.message}`
			);
		}
	}
}


//	Flags passed to every `pnpm deploy` so `workspace:*` dependencies land in
//	the bundle as real, hoisted, symlink-free files that AWS Lambda can resolve
//	at runtime.
//
//	-	`inject-workspace-packages=true`: from pnpm v10 onward, `pnpm deploy`
//		refuses a workspace that has non-injected `workspace:*` dependencies
//		(`ERR_PNPM_DEPLOY_NONINJECTED_WORKSPACE`) unless this is set. Injection
//		materializes the workspace package's own files into the deploy output
//		instead of leaving a symlink back into the monorepo source.
//	-	`node-linker=hoisted`: without this, deploy emits pnpm's default
//		symlinked `.pnpm` layout, which AWS Lambda's runtime cannot traverse.
//		Hoisted produces a flat, real-file `node_modules/` — including
//		transitive workspace dependencies.
//
//	These are passed as command flags, NOT environment variables: pnpm v11
//	silently ignores `NPM_CONFIG_NODE_LINKER`. Passing them here means the
//	consumer needs no `pnpm-workspace.yaml`/`.npmrc` changes, no `--legacy`
//	deploy, and no pinning to an old pnpm.
const PNPM_PRODUCTION_DEPLOY_FLAGS = [
	'--config.inject-workspace-packages=true',
	'--config.node-linker=hoisted',
];


class PnpmPackageManager extends PackageManager {
	name = 'pnpm';

	materializeProductionPackage( targetDirectory, environmentVariables ){
		const workspaceRoot = resolveWorkspaceRoot( this.packageDirectory );
		if( workspaceRoot ){
			this.#materializeWorkspaceProductionPackage( workspaceRoot, targetDirectory, environmentVariables );
			return;
		}

		this.runCommand({
			action:          'Materializing production package',
			command:         'pnpm',
			args:            [
				...PNPM_PRODUCTION_DEPLOY_FLAGS,
				'--filter',
				'.',
				'deploy',
				'--prod',
				targetDirectory,
			],
			targetDirectory,
			environmentVariables,
			workingDirectory: this.packageDirectory,
		});
	}

	#materializeWorkspaceProductionPackage( workspaceRoot, targetDirectory, environmentVariables ){
		const stagingDirectory = createTemporaryDirectory( 'node-aws-lambda-pnpm-deploy-' );

		try {
			this.runCommand({
				action:          'Materializing production package',
				command:         'pnpm',
				args:            [
					...PNPM_PRODUCTION_DEPLOY_FLAGS,
					'--filter',
					this.#resolveWorkspacePackageSelector( workspaceRoot ),
					'deploy',
					'--prod',
					stagingDirectory,
				],
				targetDirectory,
				environmentVariables,
				workingDirectory: workspaceRoot,
			});

			this.#assertPnpmDeployStagingOutput( stagingDirectory );
			this.#assertWorkspaceMirrorWasNotCreated( workspaceRoot );
			copyPathRecursively( stagingDirectory, targetDirectory );
		}
		finally {
			removeDirectoryRecursively( stagingDirectory );
		}
	}

	compileTypeScript( targetDirectory, environmentVariables ){
		this.runCommand({
			action:          'Compiling TypeScript',
			command:         'pnpm',
			args:            [ 'exec', 'tsc', '--project', 'tsconfig.json', '--outDir', targetDirectory ],
			targetDirectory,
			environmentVariables,
			typeScript:      true,
		});
	}

	#resolveWorkspacePackageSelector( workspaceRoot ){
		const packageName = readPackageName( this.packageDirectory );
		if( packageName )	return packageName;

		const relativePackagePath = relative( workspaceRoot, this.packageDirectory );
		if( !relativePackagePath || relativePackagePath.startsWith( '..' ) )	return '.';

		return `./${relativePackagePath.split( sep ).join( '/' )}`;
	}

	#assertPnpmDeployStagingOutput( stagingDirectory ){
		if( !doesPathExist( join( stagingDirectory, 'package.json' ) ) ){
			throw new ExpectedError(
				`pnpm deploy completed but did not produce a package.json in its staging directory.\n`
				+ `Staging directory: ${stagingDirectory}`
			);
		}
	}

	#assertWorkspaceMirrorWasNotCreated( workspaceRoot ){
		const workspaceGeneratedMirror = join( this.packageDirectory, '.node-aws-lambda', 'generated' );

		if( !doesPathExist( workspaceGeneratedMirror ) )	return;

		throw new ExpectedError(
			`pnpm deploy unexpectedly created a source-package generated mirror.\n`
			+ `Package directory: ${this.packageDirectory}\n`
			+ `Workspace root: ${workspaceRoot}\n`
			+ `Unexpected path: ${workspaceGeneratedMirror}\n`
			+ `node-aws-lambda expects pnpm workspace deploy to stage outside the workspace before copying into the generated target.`
		);
	}

}


class NpmPackageManager extends PackageManager {
	name = 'npm';

	materializeProductionPackage( targetDirectory, environmentVariables ){
		this.installProductionDependencies( targetDirectory, environmentVariables );
	}

	installProductionDependencies( targetDirectory, environmentVariables ){
		this.runCommand({
			action:          'Installing production dependencies',
			command:         'npm',
			args:            [ 'install', '--omit=dev', '--prefix', targetDirectory ],
			targetDirectory,
			environmentVariables,
		});
	}

	compileTypeScript( targetDirectory, environmentVariables ){
		this.runCommand({
			action:          'Compiling TypeScript',
			command:         'npm',
			args:            [ 'exec', '--', 'tsc', '--project', 'tsconfig.json', '--outDir', targetDirectory ],
			targetDirectory,
			environmentVariables,
			typeScript:      true,
		});
	}
}


function readPackageName( packageDirectory ){
	const packageJsonPath = join( packageDirectory, 'package.json' );
	if( !doesPathExist( packageJsonPath ) )	return null;

	try {
		const parsed = JSON.parse( readFileAsText( packageJsonPath ) );
		return typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name : null;
	}
	catch( _ ){
		return null;
	}
}


function formatCommandForMessage( command, args ){
	return [ command, ...args ].map( quoteCommandPart ).join( ' ' );
}


function quoteCommandPart( value ){
	return /^[a-zA-Z0-9._/@:=+-]+$/.test( value )
		? value
		: JSON.stringify( value );
}


export default {
	detectPackageManager,
};
