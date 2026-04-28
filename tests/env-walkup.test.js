/**
 *	findNearestRootEnvFile walks up from a start directory toward $HOME or the
 *	filesystem root, returning the first `.env` it finds.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { findNearestRootEnvFile } from '../src/Helpers/Config/index.js';


test( 'returns the .env in packageDir itself when present', () => {
	const tmp = realpathSync( mkdtempSync( join( tmpdir(), 'nal-walk-self-' ) ) );
	writeFileSync( join( tmp, '.env' ), 'FOO=bar\n' );
	assert.equal( findNearestRootEnvFile( tmp ), join( tmp, '.env' ) );
});

test( 'walks up to a parent directory holding .env', () => {
	const tmp    = realpathSync( mkdtempSync( join( tmpdir(), 'nal-walk-parent-' ) ) );
	const nested = join( tmp, 'a', 'b', 'c' );
	mkdirSync( nested, { recursive: true } );
	writeFileSync( join( tmp, '.env' ), 'FOO=bar\n' );
	assert.equal( findNearestRootEnvFile( nested ), join( tmp, '.env' ) );
});

test( 'returns null when no .env exists anywhere in ancestry', () => {
	const tmp = realpathSync( mkdtempSync( join( tmpdir(), 'nal-walk-none-' ) ) );
	assert.equal( findNearestRootEnvFile( tmp ), null );
});
