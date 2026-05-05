/**
 *	Bundle-prune tests.
 *
 *	Two layers:
 *		1.	`pruneDirectoryRecursively` in isolation - fast unit test against
 *			a hand-built tree.
 *		2.	`Lambda.build()` end-to-end - runs against a fake npm binary, then
 *			asserts the generated bundle mirrors what the zip filter would produce.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	chmodSync,
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	realpathSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
	pruneDirectoryRecursively,
	removeSymlinksEscapingDirectory,
} from '../src/Helpers/Filesystem/index.js';


//	-----------------------------------------------------------
//	1. pruneDirectoryRecursively - isolated helper behaviour
//	-----------------------------------------------------------
test( 'pruneDirectoryRecursively removes matched dirs as whole subtrees', function(){
	const root = realpathSync( mkdtempSync( join( tmpdir(), 'nal-prune-unit-' ) ) );

	mkdirSync( join( root, '.lambda', 'test_data' ), { recursive: true } );
	writeFileSync( join( root, '.lambda', 'config.json' ),            '{}' );
	writeFileSync( join( root, '.lambda', 'test_data', 'event.json' ), '{}' );
	mkdirSync( join( root, '.node-aws-lambda' ), { recursive: true } );
	writeFileSync( join( root, '.node-aws-lambda', 'config.json' ),   '{}' );

	writeFileSync( join( root, 'index.js' ),     'keep' );
	writeFileSync( join( root, 'package.json' ), '{}' );

	pruneDirectoryRecursively( root, [ '^\\.lambda$', '^\\.node-aws-lambda$' ] );

	const remaining = readdirSync( root ).sort();
	assert.deepEqual( remaining, [ 'index.js', 'package.json' ] );
});


test( 'pruneDirectoryRecursively removes matched files but descends into unmatched dirs', function(){
	const root = realpathSync( mkdtempSync( join( tmpdir(), 'nal-prune-unit-' ) ) );

	//	Shallow file match.
	writeFileSync( join( root, 'README.md' ), '# top' );
	writeFileSync( join( root, 'index.js' ),  'keep' );

	//	Nested file match inside an unmatched directory.
	mkdirSync( join( root, 'node_modules', 'foo' ), { recursive: true } );
	writeFileSync( join( root, 'node_modules', 'foo', 'README.md' ),   '# foo' );
	writeFileSync( join( root, 'node_modules', 'foo', 'index.js' ),    'module.exports = 1;' );
	writeFileSync( join( root, 'node_modules', 'foo', 'package.json' ), '{"name":"foo"}' );

	pruneDirectoryRecursively( root, [ '\\.md$' ] );

	assert.equal( existsSync( join( root, 'README.md' ) ),                          false );
	assert.equal( existsSync( join( root, 'node_modules', 'foo', 'README.md' ) ),   false );
	assert.equal( existsSync( join( root, 'index.js' ) ),                           true );
	assert.equal( existsSync( join( root, 'node_modules', 'foo', 'index.js' ) ),    true );
	assert.equal( existsSync( join( root, 'node_modules', 'foo', 'package.json' ) ), true );
});


test( 'pruneDirectoryRecursively is a no-op when nothing matches', function(){
	const root = realpathSync( mkdtempSync( join( tmpdir(), 'nal-prune-unit-' ) ) );
	writeFileSync( join( root, 'index.js' ),     'keep' );
	writeFileSync( join( root, 'package.json' ), '{}' );

	pruneDirectoryRecursively( root, [ '^never-matches$' ] );

	const remaining = readdirSync( root ).sort();
	assert.deepEqual( remaining, [ 'index.js', 'package.json' ] );
});


test( 'pruneDirectoryRecursively does not follow symlinks into their target directory', function(){
	//	Simulate what `pnpm deploy` leaves behind: `node_modules/foo` is a
	//	symlink into a virtual-store directory living *outside* the pruned
	//	tree. If prune followed symlinks it would reach out and clobber
	//	files in the target directory.
	const testRoot  = realpathSync( mkdtempSync( join( tmpdir(), 'nal-prune-symlink-' ) ) );
	const pruneRoot = join( testRoot, 'bundle' );
	const external  = join( testRoot, 'external_target' );

	mkdirSync( external, { recursive: true } );
	writeFileSync( join( external, 'README.md' ), '# should NOT be pruned' );
	writeFileSync( join( external, 'index.js' ),  'keep' );

	mkdirSync( join( pruneRoot, 'node_modules' ), { recursive: true } );
	symlinkSync( external, join( pruneRoot, 'node_modules', 'foo' ), 'dir' );

	pruneDirectoryRecursively( pruneRoot, [ '\\.md$' ] );

	//	The external target's README.md must still exist (we did not descend through the symlink).
	assert.equal( existsSync( join( external, 'README.md' ) ), true, 'external target file should be untouched' );
	//	The symlink itself is still present and still a symlink.
	assert.equal( lstatSync( join( pruneRoot, 'node_modules', 'foo' ) ).isSymbolicLink(), true );
});


test( 'pruneDirectoryRecursively unlinks a symlink whose basename matches a pattern', function(){
	const root = realpathSync( mkdtempSync( join( tmpdir(), 'nal-prune-symlink-' ) ) );

	writeFileSync( join( root, 'real.md' ), '# real' );
	symlinkSync( join( root, 'real.md' ), join( root, 'link.md' ), 'file' );

	pruneDirectoryRecursively( root, [ '\\.md$' ] );

	//	Both matched entries gone; target was a regular file and was pruned too.
	assert.equal( existsSync( join( root, 'real.md' ) ), false );
	assert.equal( existsSync( join( root, 'link.md' ) ), false );
});


test( 'pruneDirectoryRecursively tolerates broken symlinks (does not crash)', function(){
	const root = realpathSync( mkdtempSync( join( tmpdir(), 'nal-prune-broken-' ) ) );
	writeFileSync( join( root, 'keep.js' ), 'ok' );

	//	Create a symlink that points to a path that does not exist - mirrors
	//	the `pnpm deploy` virtual-store situation that crashed the build.
	symlinkSync( join( root, 'this-target-does-not-exist' ), join( root, 'dangling' ), 'file' );

	//	Must NOT throw. Non-matching broken symlink is left alone.
	assert.doesNotThrow( function(){
		pruneDirectoryRecursively( root, [ '^README\\.md$' ] );
	});
	assert.equal( lstatSync( join( root, 'dangling' ) ).isSymbolicLink(), true );
	assert.equal( existsSync( join( root, 'keep.js' ) ), true );

	//	And a matching broken symlink should be cleanly unlinked, still no throw.
	assert.doesNotThrow( function(){
		pruneDirectoryRecursively( root, [ '^dangling$' ] );
	});
	//	The symlink entry is now gone; readdir won't list it.
	assert.deepEqual( readdirSync( root ).sort(), [ 'keep.js' ] );
});


//	-----------------------------------------------------------
//	1b. removeSymlinksEscapingDirectory - isolated helper behaviour
//	-----------------------------------------------------------
test( 'removeSymlinksEscapingDirectory removes links whose target resolves outside the container', function(){
	//	Simulates the `pnpm deploy` self-reference symlink:
	//		bundle/node_modules/.pnpm/node_modules/<pkg> -> ../../../../..
	//	whose target is the *source* package directory (above `bundle`).
	const testRoot = realpathSync( mkdtempSync( join( tmpdir(), 'nal-escape-symlink-' ) ) );
	const source   = join( testRoot, 'source_pkg' );
	const bundle   = join( source, '.node-aws-lambda', 'bundle' );

	mkdirSync( join( bundle, 'node_modules', '.pnpm', 'node_modules' ), { recursive: true } );
	mkdirSync( join( bundle, 'node_modules', '.pnpm', 'foo@1.0.0', 'node_modules', 'foo' ), { recursive: true } );

	writeFileSync( join( bundle, 'index.js' ), 'export const handler = () => {};' );
	writeFileSync( join( source, 'SOURCE_ONLY.js' ), 'do not touch me' );

	//	Escape link (self-reference back to source dir).
	symlinkSync( '../../../../..', join( bundle, 'node_modules', '.pnpm', 'node_modules', 'source_pkg' ), 'dir' );

	//	In-bundle link (normal pnpm virtual store link).
	symlinkSync( '../foo@1.0.0/node_modules/foo', join( bundle, 'node_modules', '.pnpm', 'node_modules', 'foo' ), 'dir' );

	removeSymlinksEscapingDirectory( bundle );

	//	Escape link removed.
	assert.equal(
		existsSync( join( bundle, 'node_modules', '.pnpm', 'node_modules', 'source_pkg' ) ),
		false,
		'escape symlink should have been removed'
	);

	//	In-bundle link preserved.
	assert.equal(
		lstatSync( join( bundle, 'node_modules', '.pnpm', 'node_modules', 'foo' ) ).isSymbolicLink(),
		true,
		'in-bundle symlink should be preserved'
	);

	//	Source file outside the bundle is untouched.
	assert.equal( existsSync( join( source, 'SOURCE_ONLY.js' ) ), true );
});


test( 'removeSymlinksEscapingDirectory removes broken symlinks', function(){
	const root = realpathSync( mkdtempSync( join( tmpdir(), 'nal-escape-broken-' ) ) );
	writeFileSync( join( root, 'keep.js' ), 'ok' );
	symlinkSync( join( root, 'does-not-exist' ), join( root, 'broken' ), 'file' );

	removeSymlinksEscapingDirectory( root );

	assert.equal( existsSync( join( root, 'keep.js' ) ), true );
	assert.deepEqual( readdirSync( root ).sort(), [ 'keep.js' ], 'broken symlink should have been removed' );
});


test( 'removeSymlinksEscapingDirectory leaves regular files and directories alone', function(){
	const root = realpathSync( mkdtempSync( join( tmpdir(), 'nal-escape-noop-' ) ) );
	mkdirSync( join( root, 'node_modules', 'bar' ), { recursive: true } );
	writeFileSync( join( root, 'node_modules', 'bar', 'index.js' ), 'ok' );
	writeFileSync( join( root, 'top.js' ),                          'ok' );

	removeSymlinksEscapingDirectory( root );

	assert.equal( existsSync( join( root, 'node_modules', 'bar', 'index.js' ) ), true );
	assert.equal( existsSync( join( root, 'top.js' ) ),                          true );
});


//	-----------------------------------------------------------
//	2. Lambda.build() end-to-end
//	-----------------------------------------------------------

function installFakeNpmOnPath(){
	const bin = realpathSync( mkdtempSync( join( tmpdir(), 'nal-prune-fake-npm-' ) ) );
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
			'  mkdir -p "$prefix/node_modules/foo"',
			'  mkdir -p "$prefix/node_modules/@factoryaidan/node-aws-lambda"',
			'  echo "module.exports = 1;" > "$prefix/node_modules/foo/index.js"',
			'  echo "{\\"name\\":\\"foo\\"}" > "$prefix/node_modules/foo/package.json"',
			'  echo "module.exports = {};" > "$prefix/node_modules/@factoryaidan/node-aws-lambda/index.js"',
			'  echo "# foo readme" > "$prefix/node_modules/foo/README.md"',
			'  printf "%s" "$NPM_CONFIG_NODE_LINKER" > "$prefix/captured-node-linker.txt"',
			'  exit 0',
			'fi',
			'echo "unexpected fake npm command: $*" >&2',
			'exit 1',
		].join( '\n' )
	);
	chmodSync( npmPath, 0o755 );
	process.env.PATH = `${bin}:${process.env.PATH}`;
}


function makePackageDirectoryWithRealisticSource(){
	const pkg = realpathSync( mkdtempSync( join( tmpdir(), 'nal-prune-e2e-' ) ) );
	writeFileSync( join( pkg, 'package.json' ), JSON.stringify({ name: 'fixture', type: 'module' }) );
	writeFileSync( join( pkg, 'package-lock.json' ), JSON.stringify({ lockfileVersion: 3 }) );

	mkdirSync( join( pkg, 'src' ), { recursive: true } );
	writeFileSync( join( pkg, 'src', 'index.js' ), 'export const handler = async () => {};' );
	writeFileSync( join( pkg, 'src', 'helper.js' ), 'export const helper = () => 1;' );

	//	Dev-only / tool-only files copied by npm-mode JS builds before pruning.
	writeFileSync( join( pkg, 'README.md' ), '# readme' );
	writeFileSync( join( pkg, '.DS_Store' ), '' );
	writeFileSync( join( pkg, '.env' ), 'SECRET=nope' );
	writeFileSync( join( pkg, '.env.deployed' ), 'DEPLOYED=nope' );
	writeFileSync( join( pkg, '.env.local' ), 'LOCAL=nope' );
	writeFileSync( join( pkg, '.gitignore' ), 'node_modules' );
	writeFileSync( join( pkg, '.npmrc' ), 'engine-strict=false' );

	mkdirSync( join( pkg, '.lambda' ), { recursive: true } );
	writeFileSync(
		join( pkg, '.lambda', 'config.json' ),
		JSON.stringify({ FunctionName: 'test-fn', Handler: 'src/index.handler', Runtime: 'nodejs24.x' })
	);

	process.env.LAMBDA_PACKAGE_DIR = pkg;
	delete process.env.NPM_CONFIG_NODE_LINKER;
	return pkg;
}


test( 'Lambda.build() leaves the bundle on disk with only files meant for deployment', async function(){
	installFakeNpmOnPath();
	const pkg = makePackageDirectoryWithRealisticSource();
	const { default: Lambda } = await import( '../src/Lambda/index.js' );
	const lambda = new Lambda({
		client:                   { send: async () => ({ $metadata: { httpStatusCode: 200 } }) },
		waitUntilFunctionUpdated: async () => ({ state: 'SUCCESS' }),
	});

	await lambda.build();

	const bundleDir = join( pkg, '.node-aws-lambda', 'generated', 'test-fn', 'bundle' );

	//	Must survive the prune.
	const shouldExist = [
		'package.json',
		'src/index.js',
		'src/helper.js',
		'node_modules/foo/index.js',
		'node_modules/foo/package.json',
		'node_modules/@factoryaidan/node-aws-lambda/index.js',
		'captured-node-linker.txt',
	];
	for( const relative of shouldExist ){
		assert.equal(
			existsSync( join( bundleDir, relative ) ),
			true,
			`expected bundle to still contain ${relative}`
		);
	}

	//	Must have been pruned.
	const shouldNotExist = [
		'README.md',
		'node_modules/foo/README.md',
		'.DS_Store',
		'.env',
		'.env.deployed',
		'.env.local',
		'.gitignore',
		'.npmrc',
		'package-lock.json',
		'.lambda',
		'.lambda/config.json',
		'.node-aws-lambda',
		'.node-aws-lambda/config.json',
	];
	for( const relative of shouldNotExist ){
		assert.equal(
			existsSync( join( bundleDir, relative ) ),
			false,
			`expected bundle to have pruned ${relative}`
		);
	}
});
