/**
 *	Every path produced by Helpers/Config is hardcoded relative to the package
 *	directory. No CLI flags, no env-var overrides, no legacy fallbacks.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
	resolveBundleDir,
	resolveDepsDir,
	resolveDeployedEnvFile,
	resolveGeneratedDir,
	resolveLocalEnvFile,
	sanitizeGeneratedDirectoryName,
	resolveTestDataPaths,
} from '../src/Helpers/Config/index.js';


const pkg = realpathSync( mkdtempSync( join( tmpdir(), 'nal-env-resolution-' ) ) );
writeFileSync( join( pkg, 'package.json' ), JSON.stringify({ name: 'fixture' }) );

test.before( () => {
	process.env.LAMBDA_PACKAGE_DIR = pkg;
});


test( 'resolveDeployedEnvFile is hardcoded to packageDir/.lambda/.env.deployed', () => {
	assert.equal( resolveDeployedEnvFile(), join( pkg, '.lambda', '.env.deployed' ) );
});

test( 'resolveLocalEnvFile is hardcoded to packageDir/.lambda/.env.local', () => {
	assert.equal( resolveLocalEnvFile(), join( pkg, '.lambda', '.env.local' ) );
});

test( 'resolveGeneratedDir is hardcoded to packageDir/.node-aws-lambda/generated/<FunctionName>', () => {
	assert.equal( resolveGeneratedDir( 'test-fn' ), join( pkg, '.node-aws-lambda', 'generated', 'test-fn' ) );
});

test( 'sanitizeGeneratedDirectoryName preserves simple Lambda function names', () => {
	assert.equal( sanitizeGeneratedDirectoryName( 'iot_authorizer_for_mobile_clients' ), 'iot_authorizer_for_mobile_clients' );
	assert.equal( sanitizeGeneratedDirectoryName( 'product-api-authorizer.v2' ), 'product-api-authorizer.v2' );
});

test( 'sanitizeGeneratedDirectoryName flattens ARN-shaped FunctionName values', () => {
	assert.equal(
		sanitizeGeneratedDirectoryName( 'arn:aws:lambda:us-east-2:123456789012:function:iot_authorizer_for_mobile_clients' ),
		'arn_aws_lambda_us-east-2_123456789012_function_iot_authorizer_for_mobile_clients'
	);
});

test( 'sanitizeGeneratedDirectoryName rejects empty or unsafely empty FunctionName values', () => {
	assert.throws( () => sanitizeGeneratedDirectoryName( '' ), /non-empty string/ );
	assert.throws( () => sanitizeGeneratedDirectoryName( '///' ), /cannot be converted/ );
});

test( 'resolveBundleDir is hardcoded under generated/<FunctionName>/bundle', () => {
	assert.equal( resolveBundleDir( 'test-fn' ), join( pkg, '.node-aws-lambda', 'generated', 'test-fn', 'bundle' ) );
});

test( 'resolveDepsDir is hardcoded under generated/<FunctionName>/deps', () => {
	assert.equal( resolveDepsDir( 'test-fn' ), join( pkg, '.node-aws-lambda', 'generated', 'test-fn', 'deps' ) );
});

test( 'resolveTestDataPaths is hardcoded to packageDir/.lambda/test_data/{event,context}.json', () => {
	const { eventPath, contextPath } = resolveTestDataPaths();
	assert.equal( eventPath,   join( pkg, '.lambda', 'test_data', 'event.json' ) );
	assert.equal( contextPath, join( pkg, '.lambda', 'test_data', 'context.json' ) );
});


test( 'CLI env-var legacy overrides DO NOT affect any resolver', () => {
	process.env.AWS_LAMBDA_DEPLOY_ENV_FILE = '/nope/deploy.env';
	process.env.AWS_LAMBDA_ENV_FILE        = '/nope/lambda.env';
	process.env.AWS_LAMBDA_SOURCE_DIR      = '/nope/bundle';

	try {
		assert.equal( resolveDeployedEnvFile(), join( pkg, '.lambda', '.env.deployed' ) );
		assert.equal( resolveLocalEnvFile(),    join( pkg, '.lambda', '.env.local' ) );
		assert.equal( resolveBundleDir( 'test-fn' ), join( pkg, '.node-aws-lambda', 'generated', 'test-fn', 'bundle' ) );
	}
	finally {
		delete process.env.AWS_LAMBDA_DEPLOY_ENV_FILE;
		delete process.env.AWS_LAMBDA_ENV_FILE;
		delete process.env.AWS_LAMBDA_SOURCE_DIR;
	}
});
