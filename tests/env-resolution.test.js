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
	resolveDeployedEnvFile,
	resolveLocalEnvFile,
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

test( 'resolveBundleDir is hardcoded to packageDir/.node-aws-lambda/bundle', () => {
	assert.equal( resolveBundleDir(), join( pkg, '.node-aws-lambda', 'bundle' ) );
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
		assert.equal( resolveBundleDir(),       join( pkg, '.node-aws-lambda', 'bundle' ) );
	}
	finally {
		delete process.env.AWS_LAMBDA_DEPLOY_ENV_FILE;
		delete process.env.AWS_LAMBDA_ENV_FILE;
		delete process.env.AWS_LAMBDA_SOURCE_DIR;
	}
});
