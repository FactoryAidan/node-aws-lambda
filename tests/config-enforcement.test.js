/**
 *	Enforcement of the two per-package config files:
 *		.lambda/config.json             (AWS schema; Environment.Variables forbidden)
 *		.node-aws-lambda/config.json    (tool config; build.command required)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
	loadAwsFunctionConfig,
	loadNodeAwsLambdaConfig,
} from '../src/Helpers/Config/index.js';


function makePackageDirectory( label ){
	const pkg = realpathSync( mkdtempSync( join( tmpdir(), `nal-cfg-${label}-` ) ) );
	writeFileSync( join( pkg, 'package.json' ), JSON.stringify({ name: 'fixture' }) );
	return pkg;
}

function useFixture( pkg ){
	process.env.LAMBDA_PACKAGE_DIR = pkg;
}


//	-----------------------------
//	loadNodeAwsLambdaConfig
//	-----------------------------
test( 'loadNodeAwsLambdaConfig: hard-error when file is missing', () => {
	useFixture( makePackageDirectory( 'nal-missing' ) );
	assert.throws( loadNodeAwsLambdaConfig, /requires a config file at:/ );
});

test( 'loadNodeAwsLambdaConfig: hard-error when build.command is missing', () => {
	const pkg = makePackageDirectory( 'nal-no-command' );
	mkdirSync( join( pkg, '.node-aws-lambda' ), { recursive: true } );
	writeFileSync( join( pkg, '.node-aws-lambda', 'config.json' ), JSON.stringify({ build: {} }) );
	useFixture( pkg );
	assert.throws( loadNodeAwsLambdaConfig, /must define a non-empty string at `build\.command`/ );
});

test( 'loadNodeAwsLambdaConfig: hard-error when build.command is empty string', () => {
	const pkg = makePackageDirectory( 'nal-empty-command' );
	mkdirSync( join( pkg, '.node-aws-lambda' ), { recursive: true } );
	writeFileSync( join( pkg, '.node-aws-lambda', 'config.json' ), JSON.stringify({ build: { command: '   ' } }) );
	useFixture( pkg );
	assert.throws( loadNodeAwsLambdaConfig, /must define a non-empty string at `build\.command`/ );
});

test( 'loadNodeAwsLambdaConfig: returns { build: { command } } on valid input', () => {
	const pkg = makePackageDirectory( 'nal-valid' );
	mkdirSync( join( pkg, '.node-aws-lambda' ), { recursive: true } );
	writeFileSync( join( pkg, '.node-aws-lambda', 'config.json' ), JSON.stringify({ build: { command: 'echo hi' } }) );
	useFixture( pkg );
	assert.deepEqual( loadNodeAwsLambdaConfig(), { build: { command: 'echo hi' } } );
});


//	-----------------------------
//	loadAwsFunctionConfig
//	-----------------------------
test( 'loadAwsFunctionConfig: hard-error when file is missing', () => {
	useFixture( makePackageDirectory( 'aws-missing' ) );
	assert.throws( loadAwsFunctionConfig, /requires an AWS function config at:/ );
});

test( 'loadAwsFunctionConfig: hard-error when Environment.Variables is present', () => {
	const pkg = makePackageDirectory( 'aws-env-vars' );
	mkdirSync( join( pkg, '.lambda' ), { recursive: true } );
	writeFileSync(
		join( pkg, '.lambda', 'config.json' ),
		JSON.stringify({
			FunctionName: 'fn',
			Handler:      'index.handler',
			Environment:  { Variables: { FOO: 'bar' } },
		})
	);
	useFixture( pkg );
	assert.throws( loadAwsFunctionConfig, /must not define `Environment\.Variables`/ );
});

test( 'loadAwsFunctionConfig: strips Environment entirely even when Variables is absent', () => {
	const pkg = makePackageDirectory( 'aws-env-obj-no-vars' );
	mkdirSync( join( pkg, '.lambda' ), { recursive: true } );
	writeFileSync(
		join( pkg, '.lambda', 'config.json' ),
		JSON.stringify({
			FunctionName: 'fn',
			Handler:      'index.handler',
			Environment:  { },
		})
	);
	useFixture( pkg );
	const cfg = loadAwsFunctionConfig();
	assert.equal( cfg.FunctionName, 'fn' );
	assert.equal( cfg.Handler,      'index.handler' );
	assert.equal( 'Environment' in cfg, false );
});

test( 'loadAwsFunctionConfig: passes through other AWS-schema fields', () => {
	const pkg = makePackageDirectory( 'aws-schema-passthrough' );
	mkdirSync( join( pkg, '.lambda' ), { recursive: true } );
	writeFileSync(
		join( pkg, '.lambda', 'config.json' ),
		JSON.stringify({
			FunctionName: 'fn',
			Handler:      'index.handler',
			MemorySize:   512,
			Runtime:      'nodejs24.x',
			Timeout:      30,
		})
	);
	useFixture( pkg );
	const cfg = loadAwsFunctionConfig();
	assert.equal( cfg.MemorySize, 512 );
	assert.equal( cfg.Runtime,    'nodejs24.x' );
	assert.equal( cfg.Timeout,    30 );
});
