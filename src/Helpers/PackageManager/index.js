import { join } from 'node:path';

import { ExpectedError } from '../Errors/index.js';
import { resolveWorkspaceRoot } from '../Config/index.js';
import {
	doesPathExist,
	executeShellCommand,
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

	runCommand({ action, command, targetDirectory, environmentVariables, typeScript = false }){
		console.log( `📦 ${action} with ${this.name} -> ${targetDirectory}` );

		try {
			executeShellCommand( command, {
				workingDirectory:     this.packageDirectory,
				environmentVariables,
			});
		}
		catch( error ){
			if( typeScript ){
				throw new ExpectedError(
					`TypeScript compilation failed for ${this.packageDirectory}.\n`
					+ `Make sure this Lambda declares \`typescript\` in devDependencies and that \`tsconfig.json\` is valid.\n`
					+ `Package manager: ${this.name}\n`
					+ `Target: ${targetDirectory}\n`
					+ `Command: ${command}\n`
					+ `Original error: ${error.message}`
				);
			}

			throw new ExpectedError(
				`${action} failed for ${this.packageDirectory}.\n`
				+ `Package manager: ${this.name}\n`
				+ `Target: ${targetDirectory}\n`
				+ `Command: ${command}\n`
				+ `Original error: ${error.message}`
			);
		}
	}
}


class PnpmPackageManager extends PackageManager {
	name = 'pnpm';

	materializeProductionPackage( targetDirectory, environmentVariables ){
		this.runCommand({
			action:          'Materializing production package',
			command:         `pnpm deploy --filter . --prod ${JSON.stringify( targetDirectory )}`,
			targetDirectory,
			environmentVariables,
		});
	}

	compileTypeScript( targetDirectory, environmentVariables ){
		this.runCommand({
			action:          'Compiling TypeScript',
			command:         `pnpm exec tsc --project tsconfig.json --outDir ${JSON.stringify( targetDirectory )}`,
			targetDirectory,
			environmentVariables,
			typeScript:      true,
		});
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
			command:         `npm install --omit=dev --prefix ${JSON.stringify( targetDirectory )}`,
			targetDirectory,
			environmentVariables,
		});
	}

	compileTypeScript( targetDirectory, environmentVariables ){
		this.runCommand({
			action:          'Compiling TypeScript',
			command:         `npm exec -- tsc --project tsconfig.json --outDir ${JSON.stringify( targetDirectory )}`,
			targetDirectory,
			environmentVariables,
			typeScript:      true,
		});
	}
}


export default {
	detectPackageManager,
};
