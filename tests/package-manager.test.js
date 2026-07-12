import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	chmodSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

import { detectPackageManager } from '../src/Helpers/PackageManager/index.js';


function makePackageDirectory(){
	return realpathSync( mkdtempSync( join( tmpdir(), 'nal-package-manager-' ) ) );
}


function installFakeBinaryOnPath( name, script ){
	const originalPath = process.env.PATH;
	const bin = realpathSync( mkdtempSync( join( tmpdir(), `nal-fake-${name}-` ) ) );
	const binaryPath = join( bin, name );
	writeFileSync( binaryPath, script );
	writeFileSync( join( bin, `${name}.cmd` ), `@echo off\r\nnode "%~dp0\\${name}" %*\r\n` );
	chmodSync( binaryPath, 0o755 );
	process.env.PATH = `${bin}${delimiter}${process.env.PATH}`;

	return function restorePath(){
		process.env.PATH = originalPath;
	};
}


function fakeNodeBinaryScript(){
	return [
		'#!/usr/bin/env node',
		'const { mkdirSync, writeFileSync } = require( "node:fs" );',
		'const { join } = require( "node:path" );',
		'if( process.env.NAL_ARGS_FILE ){',
		'	writeFileSync( process.env.NAL_ARGS_FILE, JSON.stringify( process.argv.slice( 2 ) ) );',
		'}',
		'if( process.env.NAL_CWD_FILE ){',
		'	writeFileSync( process.env.NAL_CWD_FILE, process.cwd() );',
		'}',
		'if( process.env.NAL_ENV_FILE ){',
		'	writeFileSync( process.env.NAL_ENV_FILE, process.env.NPM_CONFIG_NODE_LINKER ?? "" );',
		'}',
		'if( process.env.NAL_EXIT_CODE ){',
		'	process.exit( Number( process.env.NAL_EXIT_CODE ) );',
		'}',
		'if( process.env.NAL_WRITE_PACKAGE_JSON !== "false" ){',
		'	const target = process.argv.at( -1 );',
		'	mkdirSync( target, { recursive: true } );',
		'	writeFileSync( join( target, "package.json" ), "{}" );',
		'}',
	].join( '\n' );
}


test( 'detectPackageManager selects npm when package-lock.json is present', () => {
	const pkg = makePackageDirectory();
	writeFileSync( join( pkg, 'package-lock.json' ), JSON.stringify({ lockfileVersion: 3 }) );

	assert.equal( detectPackageManager( pkg ).name, 'npm' );
});


test( 'detectPackageManager gives pnpm precedence over package-lock.json', () => {
	const pkg = makePackageDirectory();
	writeFileSync( join( pkg, 'package-lock.json' ), JSON.stringify({ lockfileVersion: 3 }) );
	writeFileSync( join( pkg, 'pnpm-lock.yaml' ), 'lockfileVersion: 9.0\n' );

	assert.equal( detectPackageManager( pkg ).name, 'pnpm' );
});


test( 'detectPackageManager selects pnpm for packages inside a pnpm workspace', () => {
	const root = makePackageDirectory();
	const pkg = join( root, 'packages', 'lambda' );
	mkdirSync( pkg, { recursive: true } );
	writeFileSync( join( root, 'pnpm-workspace.yaml' ), 'packages:\n  - packages/*\n' );
	writeFileSync( join( pkg, 'package-lock.json' ), JSON.stringify({ lockfileVersion: 3 }) );

	assert.equal( detectPackageManager( pkg ).name, 'pnpm' );
});


test( 'npm materializeProductionPackage runs production install against the target directory', () => {
	const pkg = makePackageDirectory();
	const target = join( pkg, 'generated', 'bundle' );
	const argsFile = join( pkg, 'npm-args.txt' );
	const envFile = join( pkg, 'npm-env.txt' );
	writeFileSync( join( pkg, 'package-lock.json' ), JSON.stringify({ lockfileVersion: 3 }) );

	const restorePath = installFakeBinaryOnPath(
		'npm',
		fakeNodeBinaryScript()
	);

	try {
		detectPackageManager( pkg ).materializeProductionPackage( target, {
			...process.env,
			NAL_ARGS_FILE:          argsFile,
			NAL_ENV_FILE:           envFile,
			NPM_CONFIG_NODE_LINKER: 'hoisted',
		});

		assert.deepEqual(
			JSON.parse( readFileSync( argsFile, 'utf8' ) ),
			[ 'install', '--omit=dev', '--prefix', target ]
		);
		assert.equal( readFileSync( envFile, 'utf8' ), 'hoisted' );
	}
	finally {
		restorePath();
	}
});


test( 'pnpm materializeProductionPackage runs workspace deploy from the workspace root', () => {
	const root = makePackageDirectory();
	const pkg = join( root, 'packages', 'lambda with spaces' );
	const target = join( root, '.node-aws-lambda', 'generated', 'lambda with spaces', 'deps' );
	const argsFile = join( root, 'pnpm-args.txt' );
	const cwdFile = join( root, 'pnpm-cwd.txt' );

	mkdirSync( pkg, { recursive: true } );
	writeFileSync( join( root, 'pnpm-workspace.yaml' ), 'packages:\n  - packages/*\n' );
	writeFileSync( join( pkg, 'package.json' ), JSON.stringify({ name: 'lambda-with-spaces' }) );

	const restorePath = installFakeBinaryOnPath(
		'pnpm',
		fakeNodeBinaryScript()
	);

	try {
		detectPackageManager( pkg ).materializeProductionPackage( target, {
			...process.env,
			NAL_ARGS_FILE: argsFile,
			NAL_CWD_FILE:  cwdFile,
		});

		const args = JSON.parse( readFileSync( argsFile, 'utf8' ) );
		assert.deepEqual(
			args.slice( 0, 6 ),
			[
				'--config.inject-workspace-packages=true',
				'--config.node-linker=hoisted',
				'--filter',
				'lambda-with-spaces',
				'deploy',
				'--prod',
			]
		);
		assert.notEqual( args[ 6 ], target );
		assert.match( args[ 6 ], /node-aws-lambda-pnpm-deploy-/ );
		assert.equal( readFileSync( cwdFile, 'utf8' ), root );
	}
	finally {
		restorePath();
	}
});


test( 'pnpm deploy requests workspace injection and a hoisted node-linker', () => {
	const pkg = makePackageDirectory();
	const target = join( pkg, 'generated', 'bundle' );
	const argsFile = join( pkg, 'pnpm-args.txt' );
	writeFileSync( join( pkg, 'pnpm-lock.yaml' ), 'lockfileVersion: 9.0\n' );

	const restorePath = installFakeBinaryOnPath(
		'pnpm',
		fakeNodeBinaryScript()
	);

	try {
		detectPackageManager( pkg ).materializeProductionPackage( target, {
			...process.env,
			NAL_ARGS_FILE: argsFile,
		});

		const args = JSON.parse( readFileSync( argsFile, 'utf8' ) );
		//	Flags must precede the `deploy` subcommand so pnpm treats them as config.
		assert.ok( args.includes( '--config.inject-workspace-packages=true' ) );
		assert.ok( args.includes( '--config.node-linker=hoisted' ) );
		assert.ok( args.indexOf( '--config.inject-workspace-packages=true' ) < args.indexOf( 'deploy' ) );
		assert.ok( args.indexOf( '--config.node-linker=hoisted' ) < args.indexOf( 'deploy' ) );
	}
	finally {
		restorePath();
	}
});


test( 'pnpm workspace materialization fails if deploy produces no package metadata', () => {
	const root = makePackageDirectory();
	const pkg = join( root, 'packages', 'lambda' );
	const target = join( root, '.node-aws-lambda', 'generated', 'lambda', 'deps' );

	mkdirSync( pkg, { recursive: true } );
	writeFileSync( join( root, 'pnpm-workspace.yaml' ), 'packages:\n  - packages/*\n' );
	writeFileSync( join( pkg, 'package.json' ), JSON.stringify({ name: 'lambda' }) );

	const restorePath = installFakeBinaryOnPath(
		'pnpm',
		fakeNodeBinaryScript()
	);

	try {
		assert.throws(
			() => detectPackageManager( pkg ).materializeProductionPackage( target, {
				...process.env,
				NAL_WRITE_PACKAGE_JSON: 'false',
			}),
			/pnpm deploy completed but did not produce a package\.json/
		);
	}
	finally {
		restorePath();
	}
});


test( 'pnpm workspace materialization fails if a source generated mirror appears', () => {
	const root = makePackageDirectory();
	const pkg = join( root, 'packages', 'lambda' );
	const target = join( root, '.node-aws-lambda', 'generated', 'lambda', 'deps' );

	mkdirSync( join( pkg, '.node-aws-lambda', 'generated' ), { recursive: true } );
	writeFileSync( join( root, 'pnpm-workspace.yaml' ), 'packages:\n  - packages/*\n' );
	writeFileSync( join( pkg, 'package.json' ), JSON.stringify({ name: 'lambda' }) );

	const restorePath = installFakeBinaryOnPath(
		'pnpm',
		fakeNodeBinaryScript()
	);

	try {
		assert.throws(
			() => detectPackageManager( pkg ).materializeProductionPackage( target, process.env ),
			/pnpm deploy unexpectedly created a source-package generated mirror/
		);
	}
	finally {
		restorePath();
	}
});


test( 'pnpm compileTypeScript runs tsc with the generated output directory', () => {
	const pkg = makePackageDirectory();
	const target = join( pkg, 'generated', 'bundle' );
	const argsFile = join( pkg, 'pnpm-args.txt' );
	writeFileSync( join( pkg, 'pnpm-lock.yaml' ), 'lockfileVersion: 9.0\n' );

	const restorePath = installFakeBinaryOnPath(
		'pnpm',
		fakeNodeBinaryScript()
	);

	try {
		detectPackageManager( pkg ).compileTypeScript( target, {
			...process.env,
			NAL_ARGS_FILE: argsFile,
		});

		assert.deepEqual(
			JSON.parse( readFileSync( argsFile, 'utf8' ) ),
			[ 'exec', 'tsc', '--project', 'tsconfig.json', '--outDir', target ]
		);
	}
	finally {
		restorePath();
	}
});


test( 'compileTypeScript wraps command failures with TypeScript guidance', () => {
	const pkg = makePackageDirectory();
	const target = join( pkg, 'generated', 'bundle' );
	writeFileSync( join( pkg, 'package-lock.json' ), JSON.stringify({ lockfileVersion: 3 }) );

	const restorePath = installFakeBinaryOnPath(
		'npm',
		fakeNodeBinaryScript()
	);

	try {
		assert.throws(
			() => detectPackageManager( pkg ).compileTypeScript( target, {
				...process.env,
				NAL_EXIT_CODE: '17',
			}),
			/TypeScript compilation failed[\s\S]*typescript[\s\S]*npm exec -- tsc/
		);
	}
	finally {
		restorePath();
	}
});
