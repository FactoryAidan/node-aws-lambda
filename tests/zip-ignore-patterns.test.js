/**
 *	Regression test: the Lambda.defaultIgnorePatterns should actually strip
 *	dev-only / tool-only files from the deployment zip.
 *
 *	Previous patterns like `\.lambda\\` (trailing backslash) could never match
 *	a POSIX basename, so `.lambda/`, `.node-aws-lambda/`, `test_data/`, and
 *	every `*.md` silently shipped to AWS. This suite builds a realistic fake
 *	bundle tree, runs it through `Zip.from`, and asserts the resulting archive
 *	contains only the files that should reach the Lambda runtime.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import Lambda from '../src/Lambda/index.js';
import Zip from '../src/Helpers/Zip/index.js';


function createFakeBundleTree(){
	const root = realpathSync( mkdtempSync( join( tmpdir(), 'nal-zip-test-' ) ) );

	//	Runtime files that MUST survive the zip.
	writeFileSync( join( root, 'index.js' ),      'export const handler = async () => {};' );
	writeFileSync( join( root, 'package.json' ),  '{"name":"fake","type":"module"}' );

	mkdirSync( join( root, 'src' ), { recursive: true });
	writeFileSync( join( root, 'src', 'helper.js' ), 'export const helper = () => 1;' );

	mkdirSync( join( root, 'node_modules', 'foo' ),             { recursive: true });
	mkdirSync( join( root, 'node_modules', '@factoryaidan', 'node-aws-lambda' ), { recursive: true });
	writeFileSync( join( root, 'node_modules', 'foo', 'index.js' ),                     'module.exports = 1;' );
	writeFileSync( join( root, 'node_modules', 'foo', 'README.md' ),                    '# foo readme (should be stripped)' );
	writeFileSync( join( root, 'node_modules', 'foo', 'package.json' ),                 '{"name":"foo"}' );
	writeFileSync( join( root, 'node_modules', '@factoryaidan', 'node-aws-lambda', 'index.js' ),
		'module.exports = {};' );

	//	Files / directories that MUST NOT reach the zip.
	writeFileSync( join( root, 'README.md' ),   '# readme' );
	writeFileSync( join( root, '.DS_Store' ),   '\u0000' );
	writeFileSync( join( root, '.env' ),        'SECRET=dont-ship' );
	writeFileSync( join( root, '.env.deployed' ), 'DEPLOYED=dont-ship' );
	writeFileSync( join( root, '.env.local' ),  'LOCAL=dont-ship' );
	writeFileSync( join( root, '.gitignore' ),  'node_modules' );
	writeFileSync( join( root, '.npmrc' ),      'engine-strict=false' );
	writeFileSync( join( root, 'package-lock.json' ), '{}' );

	mkdirSync( join( root, '.lambda', 'test_data' ), { recursive: true });
	writeFileSync( join( root, '.lambda', 'config.json' ),            '{}' );
	writeFileSync( join( root, '.lambda', '.env.deployed.example' ),  '' );
	writeFileSync( join( root, '.lambda', 'test_data', 'event.json' ), '{}' );

	mkdirSync( join( root, '.node-aws-lambda' ), { recursive: true });
	writeFileSync( join( root, '.node-aws-lambda', 'config.json' ),   '{"build":{"command":"noop"}}' );

	return root;
}


/**
 *	AdmZip stores entries with OS-native separators inside the archive. Normalize
 *	to forward slashes for cross-platform asserts.
 */
function zipEntryNames( zipInstance ){
	return zipInstance.getEntries().map(function( entry ){
		return entry.entryName.replace(/\\/g, '/');
	});
}


test( 'Zip.from excludes all known dev/tool-only files from the deployment archive', function(){
	const fakeBundleRoot = createFakeBundleTree();

	const zip = Zip.from( fakeBundleRoot, Lambda.defaultIgnorePatterns );
	const names = zipEntryNames( zip );

	//	Must be present.
	const expectedPresent = [
		'index.js',
		'package.json',
		'src/helper.js',
		'node_modules/foo/index.js',
		'node_modules/foo/package.json',
		'node_modules/@factoryaidan/node-aws-lambda/index.js',
	];
	for( const pathThatShouldShip of expectedPresent ){
		assert.ok(
			names.includes( pathThatShouldShip ),
			`expected zip to contain ${pathThatShouldShip}, got:\n  ${names.join('\n  ')}`
		);
	}

	//	Must be absent (exact paths).
	const expectedAbsentExact = [
		'README.md',
		'node_modules/foo/README.md',
		'.DS_Store',
		'.env',
		'.env.deployed',
		'.env.local',
		'.gitignore',
		'.npmrc',
		'package-lock.json',
	];
	for( const pathThatMustNotShip of expectedAbsentExact ){
		assert.ok(
			!names.includes( pathThatMustNotShip ),
			`expected zip to NOT contain ${pathThatMustNotShip}, but it did`
		);
	}

	//	Must be absent (whole subtrees).
	const expectedAbsentPrefixes = [ '.lambda/', '.node-aws-lambda/' ];
	for( const prefix of expectedAbsentPrefixes ){
		const leaked = names.filter(function( n ){ return n.startsWith( prefix ); });
		assert.equal(
			leaked.length, 0,
			`expected zip to NOT contain any entries under ${prefix}, leaked:\n  ${leaked.join('\n  ')}`
		);
	}
});


test( 'AWS_LAMBDA_IGNORE_SOURCE_PATTERNS augments, not replaces, the default set', function(){
	const originalEnv = process.env.AWS_LAMBDA_IGNORE_SOURCE_PATTERNS;
	process.env.AWS_LAMBDA_IGNORE_SOURCE_PATTERNS = '^index\\.js$';
	try {
		const fakeBundleRoot = createFakeBundleTree();

		//	Mirror what the Lambda constructor does: concat defaults + env list.
		const extra = ( process.env.AWS_LAMBDA_IGNORE_SOURCE_PATTERNS ?? '' )
			.split(',').filter(Boolean);
		const patterns = [ ...Lambda.defaultIgnorePatterns, ...extra ];

		const zip   = Zip.from( fakeBundleRoot, patterns );
		const names = zipEntryNames( zip );

		assert.ok( !names.includes( 'index.js' ),      'extra pattern should have stripped index.js' );
		assert.ok(  names.includes( 'package.json' ), 'extra pattern should not have affected package.json' );
	}
	finally {
		if( originalEnv === undefined )	delete process.env.AWS_LAMBDA_IGNORE_SOURCE_PATTERNS;
		else process.env.AWS_LAMBDA_IGNORE_SOURCE_PATTERNS = originalEnv;
	}
});


test( 'Zip.from stores paths relative to bundle roots with regex-sensitive characters', function(){
	const root = realpathSync( mkdtempSync( join( tmpdir(), 'nal-zip-test.with+[chars]-' ) ) );
	mkdirSync( join( root, 'src' ), { recursive: true });
	writeFileSync( join( root, 'index.js' ), 'export const handler = async () => {};' );
	writeFileSync( join( root, 'src', 'helper.js' ), 'export const helper = () => 1;' );

	const zip = Zip.from( root, [] );
	const names = zipEntryNames( zip );

	assert.ok( names.includes( 'index.js' ) );
	assert.ok( names.includes( 'src/helper.js' ) );
	assert.ok(
		names.every( name => !name.includes( root ) ),
		`expected zip entry names to be relative, got:\n  ${names.join('\n  ')}`
	);
});
