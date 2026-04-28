/**
 *	Behavioral tests for the Lambda class:
 *		-	build() runs the user-defined build.command in packageDir
 *		-	deploy-all / deploy-code auto-build first
 *		-	deploy-configuration / deploy-variables do NOT build
 *		-	Environment is stripped from UpdateFunctionConfiguration payloads
 *		-	deploy-variables hard-errors when .lambda/.env.deployed is missing
 *		-	deploy-variables pushes exactly { FunctionName, Environment: { Variables } }
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	realpathSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';


//	-----------------------------
//	Fixture: fresh temp package with both config files.
//	-----------------------------
function makePackageDirectory({ buildCommand, awsConfigExtras = {} } = {}){
	const pkg = realpathSync( mkdtempSync( join( tmpdir(), 'nal-lambda-deploy-' ) ) );
	writeFileSync( join( pkg, 'package.json' ), JSON.stringify({ name: 'fixture' }) );

	mkdirSync( join( pkg, '.lambda' ), { recursive: true } );
	writeFileSync(
		join( pkg, '.lambda', 'config.json' ),
		JSON.stringify({
			FunctionName: 'test-fn',
			Handler:      'index.handler',
			Runtime:      'nodejs24.x',
			...awsConfigExtras,
		})
	);

	mkdirSync( join( pkg, '.node-aws-lambda' ), { recursive: true } );
	writeFileSync(
		join( pkg, '.node-aws-lambda', 'config.json' ),
		JSON.stringify({ build: { command: buildCommand ?? 'echo noop' } })
	);

	process.env.LAMBDA_PACKAGE_DIR = pkg;
	return pkg;
}


function createMockClient(){
	const capturedCommands = [];
	const client = {
		send: async ( command ) => {
			capturedCommands.push( command );
			return { $metadata: { httpStatusCode: 200 } };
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


//	-----------------------------
//	build()
//	-----------------------------
test( 'build() runs the configured build.command in packageDir', async () => {
	const pkg = makePackageDirectory({ buildCommand: 'mkdir -p .node-aws-lambda/bundle && echo ok > .node-aws-lambda/bundle/marker' });
	const { client } = createMockClient();
	const Lambda = await importLambdaClass();
	const lambda = new Lambda({ client, waitUntilFunctionUpdated: mockWaiter });

	await lambda.build();

	assert.equal( existsSync( join( pkg, '.node-aws-lambda', 'bundle', 'marker' ) ), true );
});

test( 'build() wipes an existing bundle directory before running build.command', async () => {
	const pkg = makePackageDirectory({ buildCommand: 'mkdir -p .node-aws-lambda/bundle && echo post > .node-aws-lambda/bundle/post' });

	//	Seed the bundle dir with a stale file that the build must erase.
	mkdirSync( join( pkg, '.node-aws-lambda', 'bundle' ), { recursive: true } );
	writeFileSync( join( pkg, '.node-aws-lambda', 'bundle', 'stale' ), 'leftover' );

	const { client } = createMockClient();
	const Lambda = await importLambdaClass();
	const lambda = new Lambda({ client, waitUntilFunctionUpdated: mockWaiter });

	await lambda.build();

	assert.equal( existsSync( join( pkg, '.node-aws-lambda', 'bundle', 'stale' ) ), false, 'stale file should be deleted' );
	assert.equal( existsSync( join( pkg, '.node-aws-lambda', 'bundle', 'post' ) ),  true,  'new file should be present' );
});


//	-----------------------------
//	deploy-configuration does NOT build and strips Environment
//	-----------------------------
test( 'deployConfiguration() does NOT run build.command', async () => {
	const pkg = makePackageDirectory({ buildCommand: 'exit 1' });	//	would blow up if invoked
	const { client, capturedCommands } = createMockClient();
	const Lambda = await importLambdaClass();
	const lambda = new Lambda({ client, waitUntilFunctionUpdated: mockWaiter });

	await lambda.deployConfiguration();

	//	Only one UpdateFunctionConfigurationCommand was sent.
	assert.equal( capturedCommands.length, 1 );

	//	Bundle dir was never touched because build didn't run.
	assert.equal( existsSync( join( pkg, '.node-aws-lambda', 'bundle' ) ), false );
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

test( 'deployVariables() does NOT run build.command', async () => {
	const pkg = makePackageDirectory({ buildCommand: 'exit 1' });
	writeFileSync( join( pkg, '.lambda', '.env.deployed' ), 'KEY=val\n' );
	const { client, capturedCommands } = createMockClient();
	const Lambda = await importLambdaClass();
	const lambda = new Lambda({ client, waitUntilFunctionUpdated: mockWaiter });

	await lambda.deployVariables();

	assert.equal( capturedCommands.length, 1 );
	assert.equal( existsSync( join( pkg, '.node-aws-lambda', 'bundle' ) ), false );
});


//	-----------------------------
//	deploy-code / deploy-all DO auto-build
//	-----------------------------
test( 'deployCode() runs build.command before uploading', async () => {
	const pkg = makePackageDirectory({
		//	Populate the bundle with an index.js so Zip has something to upload.
		buildCommand: 'mkdir -p .node-aws-lambda/bundle && echo "export const handler = () => {}" > .node-aws-lambda/bundle/index.js',
	});

	const { client, capturedCommands } = createMockClient();
	const Lambda = await importLambdaClass();
	const lambda = new Lambda({ client, waitUntilFunctionUpdated: mockWaiter });

	await lambda.deployCode();

	//	The build ran (sentinel file present).
	assert.equal( existsSync( join( pkg, '.node-aws-lambda', 'bundle', 'index.js' ) ), true );

	//	Exactly one UpdateFunctionCode command was sent.
	assert.equal( capturedCommands.length, 1 );
	assert.equal( capturedCommands[0].constructor.name, 'UpdateFunctionCodeCommand' );
});

test( 'deployAll() runs build.command and sends both config + code updates', async () => {
	const pkg = makePackageDirectory({
		buildCommand: 'mkdir -p .node-aws-lambda/bundle && echo "export const handler = () => {}" > .node-aws-lambda/bundle/index.js',
	});

	const { client, capturedCommands } = createMockClient();
	const Lambda = await importLambdaClass();
	const lambda = new Lambda({ client, waitUntilFunctionUpdated: mockWaiter });

	await lambda.deployAll();

	assert.equal( existsSync( join( pkg, '.node-aws-lambda', 'bundle', 'index.js' ) ), true );
	const sent = capturedCommands.map( c => c.constructor.name );
	assert.deepEqual( sent, [ 'UpdateFunctionConfigurationCommand', 'UpdateFunctionCodeCommand' ] );

	//	Environment must NOT be in the configuration payload.
	const configInput = capturedCommands[0].input;
	assert.equal( 'Environment' in configInput, false );
});
