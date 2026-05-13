/**
 *	Behavioral tests for the Lambda class:
 *		-	build() owns generated bundle construction
 *		-	deploy-all / deploy-code auto-build first
 *		-	deploy-configuration / deploy-variables do NOT build
 *		-	Environment is stripped from UpdateFunctionConfiguration payloads
 *		-	deploy-variables hard-errors when .lambda/.env.deployed is missing
 *		-	deploy-variables pushes exactly { FunctionName, Environment: { Variables } }
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	readdirSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import dotenv from 'dotenv';


//	-----------------------------
//	Fixture: fresh temp package with Lambda config.
//	-----------------------------
function makePackageDirectory({ awsConfigExtras = {}, typeScript = false, lockfile = true } = {}){
	const pkg = realpathSync( mkdtempSync( join( tmpdir(), 'nal-lambda-deploy-' ) ) );
	writeFileSync( join( pkg, 'package.json' ), JSON.stringify({ name: 'fixture', type: 'module' }) );
	if( lockfile ){
		writeFileSync( join( pkg, 'package-lock.json' ), JSON.stringify({ lockfileVersion: 3 }) );
	}

	mkdirSync( join( pkg, 'src' ), { recursive: true } );
	writeFileSync(
		join( pkg, 'src', typeScript ? 'index.ts' : 'index.js' ),
		'export const handler = async () => {};\n'
	);

	if( typeScript ){
		writeFileSync(
			join( pkg, 'tsconfig.json' ),
			JSON.stringify({
				compilerOptions: { rootDir: '.', outDir: '.node-aws-lambda/generated/test-fn/bundle' },
				include: [ 'src/**/*' ],
			})
		);
	}

	mkdirSync( join( pkg, '.lambda' ), { recursive: true } );
	writeFileSync(
		join( pkg, '.lambda', 'config.json' ),
		JSON.stringify({
			FunctionName: 'test-fn',
			Handler:      'src/index.handler',
			Runtime:      'nodejs24.x',
			...awsConfigExtras,
		})
	);

	process.env.LAMBDA_PACKAGE_DIR = pkg;
	return pkg;
}


function createMockClient({ response } = {}){
	const capturedCommands = [];
	const client = {
		send: async ( command ) => {
			capturedCommands.push( command );
			return response ?? { $metadata: { httpStatusCode: 200 } };
		},
	};
	return { client, capturedCommands };
}


async function mockWaiter(){
	return { state: 'SUCCESS' };
}


async function importLambdaClass(){
	const module = await import( '../src/Lambda/index.js' );
	return module.default;
}


function installFakeNpmOnPath(){
	const bin = realpathSync( mkdtempSync( join( tmpdir(), 'nal-fake-npm-bin-' ) ) );
	const npmPath = join( bin, 'npm' );
	writeFileSync(
		npmPath,
		[
			'#!/bin/sh',
			'set -eu',
			'if [ "$1" = "install" ]; then',
			'  prefix=""',
			'  while [ "$#" -gt 0 ]; do',
			'    if [ "$1" = "--prefix" ]; then shift; prefix="$1"; fi',
			'    shift || true',
			'  done',
			'  mkdir -p "$prefix/node_modules/runtime-dep"',
			'  echo "module.exports = {};" > "$prefix/node_modules/runtime-dep/index.js"',
			'  exit 0',
			'fi',
			'if [ "$1" = "exec" ]; then',
			'  out=""',
			'  previous=""',
			'  for argument in "$@"; do',
			'    if [ "$previous" = "--outDir" ]; then out="$argument"; fi',
			'    previous="$argument"',
			'  done',
			'  mkdir -p "$out/src"',
			'  echo "export const handler = async () => {};" > "$out/src/index.js"',
			'  exit 0',
			'fi',
			'echo "unexpected fake npm command: $*" >&2',
			'exit 1',
		].join( '\n' )
	);
	chmodSync( npmPath, 0o755 );
	process.env.PATH = `${bin}:${process.env.PATH}`;
}


//	-----------------------------
//	build()
//	-----------------------------
test( 'build() creates JavaScript bundle under generated/<FunctionName>/bundle', async () => {
	installFakeNpmOnPath();
	const pkg = makePackageDirectory();
	const { client } = createMockClient();
	const Lambda = await importLambdaClass();
	const lambda = new Lambda({ client, waitUntilFunctionUpdated: mockWaiter });

	await lambda.build();

	assert.equal( existsSync( join( pkg, '.node-aws-lambda', 'generated', 'test-fn', 'bundle', 'src', 'index.js' ) ), true );
	assert.equal( existsSync( join( pkg, '.node-aws-lambda', 'generated', 'test-fn', 'bundle', 'node_modules', 'runtime-dep', 'index.js' ) ), true );
});

test( 'build() wipes an existing generated bundle directory before rebuilding', async () => {
	installFakeNpmOnPath();
	const pkg = makePackageDirectory();

	//	Seed the bundle dir with a stale file that the build must erase.
	mkdirSync( join( pkg, '.node-aws-lambda', 'generated', 'test-fn', 'bundle' ), { recursive: true } );
	writeFileSync( join( pkg, '.node-aws-lambda', 'generated', 'test-fn', 'bundle', 'stale' ), 'leftover' );

	const { client } = createMockClient();
	const Lambda = await importLambdaClass();
	const lambda = new Lambda({ client, waitUntilFunctionUpdated: mockWaiter });

	await lambda.build();

	assert.equal( existsSync( join( pkg, '.node-aws-lambda', 'generated', 'test-fn', 'bundle', 'stale' ) ), false, 'stale file should be deleted' );
	assert.equal( existsSync( join( pkg, '.node-aws-lambda', 'generated', 'test-fn', 'bundle', 'src', 'index.js' ) ), true, 'new file should be present' );
});

test( 'build() creates TypeScript bundle without copied .ts sources', async () => {
	installFakeNpmOnPath();
	const pkg = makePackageDirectory({ typeScript: true, awsConfigExtras: { Handler: 'src/index.handler' } });
	const { client } = createMockClient();
	const Lambda = await importLambdaClass();
	const lambda = new Lambda({ client, waitUntilFunctionUpdated: mockWaiter });

	await lambda.build();

	const bundleDir = join( pkg, '.node-aws-lambda', 'generated', 'test-fn', 'bundle' );
	assert.equal( existsSync( join( bundleDir, 'src', 'index.js' ) ), true );
	assert.equal( existsSync( join( bundleDir, 'src', 'index.ts' ) ), false );
	assert.equal( existsSync( join( bundleDir, 'tsconfig.json' ) ), false );
	assert.equal( existsSync( join( bundleDir, 'package.json' ) ), true );
	assert.equal( existsSync( join( bundleDir, 'node_modules', 'runtime-dep', 'index.js' ) ), true );
});

test( 'build() fails early when the generated bundle is missing the configured handler file', async () => {
	installFakeNpmOnPath();
	makePackageDirectory({ typeScript: true, awsConfigExtras: { Handler: 'index.handler' } });
	const { client } = createMockClient();
	const Lambda = await importLambdaClass();
	const lambda = new Lambda({ client, waitUntilFunctionUpdated: mockWaiter });

	await assert.rejects(
		() => lambda.build(),
		/Generated bundle is missing configured handler file[\s\S]*Handler: index\.handler/
	);
});


//	-----------------------------
//	deploy-configuration does NOT build and strips Environment
//	-----------------------------
test( 'deployConfiguration() does NOT build', async () => {
	const pkg = makePackageDirectory();
	const { client, capturedCommands } = createMockClient();
	const Lambda = await importLambdaClass();
	const lambda = new Lambda({ client, waitUntilFunctionUpdated: mockWaiter });

	await lambda.deployConfiguration();

	//	Only one UpdateFunctionConfigurationCommand was sent.
	assert.equal( capturedCommands.length, 1 );

	//	Bundle dir was never touched because build didn't run.
	assert.equal( existsSync( join( pkg, '.node-aws-lambda', 'generated', 'test-fn', 'bundle' ) ), false );
});

test( 'deployConfiguration() does not require package-manager detection', async () => {
	makePackageDirectory({ lockfile: false });
	const { client, capturedCommands } = createMockClient();
	const Lambda = await importLambdaClass();
	const lambda = new Lambda({ client, waitUntilFunctionUpdated: mockWaiter });

	await lambda.deployConfiguration();

	assert.equal( capturedCommands.length, 1 );
});

test( 'deployConfiguration() payload has Environment stripped', async () => {
	//	Write a lawful config (no Environment.Variables), but simulate the case
	//	where some downstream code has added Environment back.
	makePackageDirectory();
	const { client, capturedCommands } = createMockClient();
	const Lambda = await importLambdaClass();
	const lambda = new Lambda({ client, waitUntilFunctionUpdated: mockWaiter });

	//	Simulate a worst-case: directly sneak Environment back onto the
	//	instance, then confirm the payload still has it stripped.
	lambda.awsFunctionConfig.Environment = { Variables: { SHOULD_NOT_LEAK: 'oops' } };

	await lambda.deployConfiguration();
	const input = capturedCommands[0].input;

	assert.equal( 'Environment' in input, false, 'Environment must be stripped from payload' );
});


//	-----------------------------
//	deploy-variables
//	-----------------------------
test( 'deployVariables() hard-errors when .lambda/.env.deployed is missing', async () => {
	makePackageDirectory();
	const { client } = createMockClient();
	const Lambda = await importLambdaClass();
	const lambda = new Lambda({ client, waitUntilFunctionUpdated: mockWaiter });

	await assert.rejects(
		() => lambda.deployVariables(),
		/requires .*\.lambda\/\.env\.deployed to exist/,
	);
});

test( 'deployVariables() pushes exactly { FunctionName, Environment: { Variables } }', async () => {
	const pkg = makePackageDirectory();
	writeFileSync( join( pkg, '.lambda', '.env.deployed' ), 'KEY_A=value_a\nKEY_B=value_b\n' );

	const { client, capturedCommands } = createMockClient();
	const Lambda = await importLambdaClass();
	const lambda = new Lambda({ client, waitUntilFunctionUpdated: mockWaiter });

	await lambda.deployVariables();

	assert.equal( capturedCommands.length, 1 );
	const input = capturedCommands[0].input;
	assert.deepEqual( Object.keys( input ).sort(), [ 'Environment', 'FunctionName' ] );
	assert.equal( input.FunctionName, 'test-fn' );
	assert.deepEqual( input.Environment.Variables, { KEY_A: 'value_a', KEY_B: 'value_b' } );
});

test( 'deployVariables() does NOT build', async () => {
	const pkg = makePackageDirectory();
	writeFileSync( join( pkg, '.lambda', '.env.deployed' ), 'KEY=val\n' );
	const { client, capturedCommands } = createMockClient();
	const Lambda = await importLambdaClass();
	const lambda = new Lambda({ client, waitUntilFunctionUpdated: mockWaiter });

	await lambda.deployVariables();

	assert.equal( capturedCommands.length, 1 );
	assert.equal( existsSync( join( pkg, '.node-aws-lambda', 'generated', 'test-fn', 'bundle' ) ), false );
});


//	-----------------------------
//	fetch-variables
//	-----------------------------
test( 'fetchVariables() gets function configuration and does NOT build', async () => {
	const pkg				= makePackageDirectory();
	const { client, capturedCommands }	= createMockClient({
		response: { Environment: { Variables: { KEY: 'value' } } },
	});
	const Lambda				= await importLambdaClass();
	const lambda				= new Lambda({ client, waitUntilFunctionUpdated: mockWaiter });

	await lambda.fetchVariables();

	assert.equal( capturedCommands.length, 1 );
	assert.equal( capturedCommands[0].constructor.name, 'GetFunctionConfigurationCommand' );
	assert.deepEqual( capturedCommands[0].input, { FunctionName: 'test-fn' } );
	assert.equal( existsSync( join( pkg, '.node-aws-lambda', 'generated', 'test-fn', 'bundle' ) ), false );
});

test( 'fetchVariables() backs up existing deployed env and writes fetched dotenv with metadata comments', async () => {
	const pkg			= makePackageDirectory();
	const deployedEnvPath	= join( pkg, '.lambda', '.env.deployed' );
	const variables		= {
		B_KEY:		'two words',
		A_KEY:		'line\nquoted "value"',
		EMPTY_KEY: '',
	};
	writeFileSync( deployedEnvPath, 'OLD=local\n' );

	const before		= Math.floor( Date.now() / 1000 );
	const { client }	= createMockClient({
		response: { Environment: { Variables: variables } },
	});
	const Lambda		= await importLambdaClass();
	const lambda		= new Lambda({ client, waitUntilFunctionUpdated: mockWaiter });

	await lambda.fetchVariables();
	const after = Math.floor( Date.now() / 1000 );

	const backupFiles = readdirSync( join( pkg, '.lambda' ) )
		.filter( filename => /^\.env\.deployed\.backup-\d+$/.test( filename ) );
	assert.equal( backupFiles.length, 1 );
	assert.equal( readFileSync( join( pkg, '.lambda', backupFiles[0] ), 'utf8' ), 'OLD=local\n' );

	const backupTimestamp	= Number( backupFiles[0].replace( '.env.deployed.backup-', '' ) );
	assert.ok( backupTimestamp >= before );
	assert.ok( backupTimestamp <= after );

	const contents = readFileSync( deployedEnvPath, 'utf8' );
	assert.match(
		contents,
		/^# Lambda FunctionName: test-fn\n# FetchedAtUTC: \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z\n\n/
	);
	assert.deepEqual( dotenv.parse( contents ), variables );
	assert.deepEqual(
		contents.trimEnd().split( '\n' ).slice( 3 ).filter( line => line.includes( '=' ) ).map( line => line.split( '=' )[0] ),
		[ 'A_KEY', 'B_KEY', 'EMPTY_KEY' ]
	);
});


//	-----------------------------
//	deploy-code / deploy-all DO auto-build
//	-----------------------------
test( 'deployCode() builds before uploading', async () => {
	installFakeNpmOnPath();
	const pkg = makePackageDirectory();

	const { client, capturedCommands } = createMockClient();
	const Lambda = await importLambdaClass();
	const lambda = new Lambda({ client, waitUntilFunctionUpdated: mockWaiter });

	await lambda.deployCode();

	//	The build ran (sentinel file present).
	assert.equal( existsSync( join( pkg, '.node-aws-lambda', 'generated', 'test-fn', 'bundle', 'src', 'index.js' ) ), true );

	//	Exactly one UpdateFunctionCode command was sent.
	assert.equal( capturedCommands.length, 1 );
	assert.equal( capturedCommands[0].constructor.name, 'UpdateFunctionCodeCommand' );
});

test( 'deployAll() builds and sends both config + code updates', async () => {
	installFakeNpmOnPath();
	const pkg = makePackageDirectory();

	const { client, capturedCommands } = createMockClient();
	const Lambda = await importLambdaClass();
	const lambda = new Lambda({ client, waitUntilFunctionUpdated: mockWaiter });

	await lambda.deployAll();

	assert.equal( existsSync( join( pkg, '.node-aws-lambda', 'generated', 'test-fn', 'bundle', 'src', 'index.js' ) ), true );
	const sent = capturedCommands.map( c => c.constructor.name );
	assert.deepEqual( sent, [ 'UpdateFunctionConfigurationCommand', 'UpdateFunctionCodeCommand' ] );

	//	Environment must NOT be in the configuration payload.
	const configInput = capturedCommands[0].input;
	assert.equal( 'Environment' in configInput, false );
});
