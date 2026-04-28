/**
 *	Verifies resolvePackageDir() returns the expected path under several env
 *	var permutations that mimic how pnpm / npm invoke bins.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { resolvePackageDir } from '../src/Helpers/Package/index.js';


const tmp  = realpathSync( mkdtempSync( join( tmpdir(), 'nal-pkgdir-' ) ) );
const repo = join( tmp, 'repo' );
const pkg  = join( repo, 'packages', 'foo' );
mkdirSync( pkg, { recursive: true } );
writeFileSync( join( repo, 'pnpm-workspace.yaml' ), "packages:\n  - 'packages/*'\n" );
writeFileSync( join( repo, 'package.json' ), JSON.stringify({ name: 'root', private: true }) );
writeFileSync( join( pkg,  'package.json' ), JSON.stringify({ name: 'foo'  }) );


const originalCwd = process.cwd();
const ISOLATED_KEYS = [ 'LAMBDA_PACKAGE_DIR', 'npm_package_json', 'INIT_CWD' ];

function reset(){
	for( const k of ISOLATED_KEYS )	delete process.env[k];
	process.chdir( originalCwd );
}


test( 'LAMBDA_PACKAGE_DIR wins over everything else', () => {
	reset();
	process.env.LAMBDA_PACKAGE_DIR = pkg;
	process.env.npm_package_json   = join( repo, 'package.json' );
	process.env.INIT_CWD           = repo;
	assert.equal( resolvePackageDir(), pkg );
});

test( 'npm_package_json dirname wins when LAMBDA_PACKAGE_DIR unset', () => {
	reset();
	process.env.npm_package_json = join( pkg, 'package.json' );
	process.env.INIT_CWD         = repo;
	process.chdir( repo );
	assert.equal( resolvePackageDir(), pkg );
});

test( 'cwd walk-up beats INIT_CWD (simulates `pnpm --filter <pkg> run` from repo root)', () => {
	//	When a user runs `pnpm --filter <pkg> run <script>` from the workspace root,
	//	pnpm sets cwd to the target package but INIT_CWD to the workspace root
	//	(which ALSO has a package.json). Earlier versions trusted INIT_CWD first and
	//	silently resolved the wrong package - this test guards against that regression.
	reset();
	process.env.INIT_CWD = repo;
	process.chdir( pkg );
	assert.equal( resolvePackageDir(), pkg );
});

test( 'INIT_CWD used as last-resort fallback when cwd walk-up finds nothing', () => {
	reset();
	const orphan = realpathSync( mkdtempSync( join( tmpdir(), 'nal-pkgdir-orphan-' ) ) );
	process.env.INIT_CWD = pkg;
	process.chdir( orphan );
	assert.equal( resolvePackageDir(), pkg );
});

test( 'walks up from cwd to the nearest package.json', () => {
	reset();
	const nested = join( pkg, 'a', 'b' );
	mkdirSync( nested, { recursive: true } );
	process.chdir( nested );
	assert.equal( resolvePackageDir(), pkg );
});

test.after( reset );
