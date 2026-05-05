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
import { join } from 'node:path';

import { detectPackageManager } from '../src/Helpers/PackageManager/index.js';


function makePackageDirectory(){
	return realpathSync( mkdtempSync( join( tmpdir(), 'nal-package-manager-' ) ) );
}


function installFakeBinaryOnPath( name, script ){
	const originalPath = process.env.PATH;
	const bin = realpathSync( mkdtempSync( join( tmpdir(), `nal-fake-${name}-` ) ) );
	const binaryPath = join( bin, name );
	writeFileSync( binaryPath, script );
	chmodSync( binaryPath, 0o755 );
	process.env.PATH = `${bin}:${process.env.PATH}`;

	return function restorePath(){
		process.env.PATH = originalPath;
	};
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
		[
			'#!/bin/sh',
			'set -eu',
			'printf "%s" "$*" > "$NAL_ARGS_FILE"',
			'printf "%s" "$NPM_CONFIG_NODE_LINKER" > "$NAL_ENV_FILE"',
		].join( '\n' )
	);

	try {
		detectPackageManager( pkg ).materializeProductionPackage( target, {
			...process.env,
			NAL_ARGS_FILE:          argsFile,
			NAL_ENV_FILE:           envFile,
			NPM_CONFIG_NODE_LINKER: 'hoisted',
		});

		assert.equal( readFileSync( argsFile, 'utf8' ), `install --omit=dev --prefix ${target}` );
		assert.equal( readFileSync( envFile, 'utf8' ), 'hoisted' );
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
		[
			'#!/bin/sh',
			'set -eu',
			'printf "%s" "$*" > "$NAL_ARGS_FILE"',
		].join( '\n' )
	);

	try {
		detectPackageManager( pkg ).compileTypeScript( target, {
			...process.env,
			NAL_ARGS_FILE: argsFile,
		});

		assert.equal( readFileSync( argsFile, 'utf8' ), `exec tsc --project tsconfig.json --outDir ${target}` );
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
		[
			'#!/bin/sh',
			'exit 17',
		].join( '\n' )
	);

	try {
		assert.throws(
			() => detectPackageManager( pkg ).compileTypeScript( target, process.env ),
			/TypeScript compilation failed[\s\S]*typescript[\s\S]*npm exec -- tsc/
		);
	}
	finally {
		restorePath();
	}
});
