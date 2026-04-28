/**
 *	Shared helpers for node-aws-lambda test suites.
 *	Each suite creates a temp "package directory" with the files it needs,
 *	points LAMBDA_PACKAGE_DIR at it, and then dynamically imports the module
 *	under test so that module-load-time config readers see the fake package.
 */
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';


export function createTemporaryPackageDirectory(){
	//	realpathSync because macOS's /var is a symlink to /private/var.
	const dir = realpathSync( mkdtempSync( join( tmpdir(), 'nal-test-' ) ) );
	writeFileSync( join( dir, 'package.json' ), JSON.stringify({ name: 'test-fixture' }) );
	return dir;
}


export function writeAwsFunctionConfig( packageDirectory, config ){
	const dir = join( packageDirectory, '.lambda' );
	mkdirSync( dir, { recursive: true } );
	writeFileSync( join( dir, 'config.json' ), JSON.stringify( config, null, 2 ) );
}


export function writeNodeAwsLambdaConfig( packageDirectory, config ){
	const dir = join( packageDirectory, '.node-aws-lambda' );
	mkdirSync( dir, { recursive: true } );
	writeFileSync( join( dir, 'config.json' ), JSON.stringify( config, null, 2 ) );
}


export function writeDeployedEnvFile( packageDirectory, contents ){
	const dir = join( packageDirectory, '.lambda' );
	mkdirSync( dir, { recursive: true } );
	writeFileSync( join( dir, '.env.deployed' ), contents );
}


export function writeLocalEnvFile( packageDirectory, contents ){
	const dir = join( packageDirectory, '.lambda' );
	mkdirSync( dir, { recursive: true } );
	writeFileSync( join( dir, '.env.local' ), contents );
}


export function writeTestData( packageDirectory, { event = {}, context = {} } = {} ){
	const dir = join( packageDirectory, '.lambda', 'test_data' );
	mkdirSync( dir, { recursive: true } );
	writeFileSync( join( dir, 'event.json' ),   JSON.stringify( event   ) );
	writeFileSync( join( dir, 'context.json' ), JSON.stringify( context ) );
}


export function installFakePackageDirectoryEnvironment( packageDirectory ){
	process.env.LAMBDA_PACKAGE_DIR = packageDirectory;
}
