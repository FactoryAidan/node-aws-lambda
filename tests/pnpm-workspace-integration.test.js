/**
 *	Real-pnpm workspace integration test.
 *
 *	Unlike the rest of the suite (which fakes the package-manager binary), this
 *	runs a REAL `pnpm` against a real two-package workspace and asserts that
 *	`Lambda.build()` materializes `workspace:*` dependencies — including the
 *	TRANSITIVE one — as real, hoisted, symlink-free files. This is the behavior
 *	v0.0.5 fixed: pnpm >=10 gates `pnpm deploy` behind injection, and the tool
 *	passes `--config.inject-workspace-packages=true --config.node-linker=hoisted`.
 *	The fake-binary tests can only assert the CLI args; this proves the real
 *	result on disk.
 *
 *	Hermetic-by-default: the test SKIPS (never fails) unless a real pnpm >=10 is
 *	on PATH and `pnpm install` succeeds, so environments without pnpm (or offline)
 *	still pass `npm test`. It downloads nothing external (the fixture graph is
 *	pure `workspace:*` deps) but does use the ambient pnpm content-addressable
 *	store, like any real pnpm invocation.
 *
 *	Assumption: the machine's global pnpm config is at defaults. If a developer
 *	has globally forced `node-linker=hoisted` / `inject-workspace-packages=true`,
 *	the symlink assertions could pass even with the tool's flags reverted, so the
 *	regression-catching relies on default global config.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';


const RUN_ON_WINDOWS_SHELL = process.platform === 'win32';
const PNPM_TIMEOUT_MS      = 120_000;


//	Decide at load time whether a usable pnpm is present. Returns a skip reason
//	string (truthy → skipped) or null (→ run).
function detectPnpmSkipReason(){
	let version;
	try {
		version = execFileSync( 'pnpm', [ '--version' ], {
			encoding: 'utf8',
			stdio:    [ 'ignore', 'pipe', 'ignore' ],
			shell:    RUN_ON_WINDOWS_SHELL,
			timeout:  PNPM_TIMEOUT_MS,
		}).trim();
	}
	catch {
		return 'pnpm is not installed on PATH';
	}

	//	Guard the parse: empty / polluted output must not slip through as major 0.
	if( !/^\d+\./.test( version ) )	return `could not parse pnpm version '${version}'`;
	const major = Number( version.split( '.' )[ 0 ] );
	if( major < 10 )				return `pnpm ${version} is < 10 (workspace deploy injection requires pnpm >=10)`;
	return null;
}


function buildWorkspaceFixture(){
	//	realpathSync because macOS /var is a symlink to /private/var and the tool
	//	resolves real paths.
	const root = realpathSync( mkdtempSync( join( tmpdir(), 'nal-pnpm-integration-' ) ) );

	writeFileSync( join( root, 'pnpm-workspace.yaml' ), "packages:\n  - 'app'\n  - 'packages/*'\n" );
	writeFileSync( join( root, 'package.json' ), JSON.stringify({ name: 'root', private: true }) );

	//	app → @scope/lib → @scope/two : a transitive workspace chain, the exact
	//	shape that failed to resolve before v0.0.5.
	mkdirSync( join( root, 'app', '.lambda' ), { recursive: true } );
	writeFileSync(
		join( root, 'app', 'package.json' ),
		JSON.stringify({
			name:         'app',
			type:         'module',
			main:         'index.js',
			dependencies: { '@scope/lib': 'workspace:*' },
		})
	);
	writeFileSync(
		join( root, 'app', 'index.js' ),
		"import { v, w } from '@scope/lib';\nexport const handler = async () => ({ v, w });\n"
	);
	writeFileSync(
		join( root, 'app', '.lambda', 'config.json' ),
		JSON.stringify({ FunctionName: 'app-fn', Handler: 'index.handler', Runtime: 'nodejs24.x' })
	);

	mkdirSync( join( root, 'packages', 'lib', 'src' ), { recursive: true } );
	writeFileSync(
		join( root, 'packages', 'lib', 'package.json' ),
		JSON.stringify({
			name:         '@scope/lib',
			version:      '1.0.0',
			type:         'module',
			main:         'src/index.js',
			exports:      { '.': './src/index.js' },
			dependencies: { '@scope/two': 'workspace:*' },
			files:        [ 'src' ],
		})
	);
	writeFileSync(
		join( root, 'packages', 'lib', 'src', 'index.js' ),
		"export { w } from '@scope/two';\nexport const v = 42;\n"
	);

	mkdirSync( join( root, 'packages', 'two', 'src' ), { recursive: true } );
	writeFileSync(
		join( root, 'packages', 'two', 'package.json' ),
		JSON.stringify({
			name:    '@scope/two',
			version: '1.0.0',
			type:    'module',
			main:    'src/index.js',
			exports: { '.': './src/index.js' },
			files:   [ 'src' ],
		})
	);
	writeFileSync( join( root, 'packages', 'two', 'src', 'index.js' ), 'export const w = 7;\n' );

	return root;
}


//	Recursively count symlinks WITHOUT following them (lstat).
function countSymlinks( directory ){
	let count = 0;
	for( const entry of readdirSync( directory ) ){
		const full = join( directory, entry );
		const stats = lstatSync( full );
		if( stats.isSymbolicLink() ){ count++; continue; }
		if( stats.isDirectory() )     count += countSymlinks( full );
	}
	return count;
}


const pnpmSkipReason = detectPnpmSkipReason();


test(
	'real pnpm >=10 build materializes workspace:* deps (incl. transitive) as real hoisted files',
	async ( t ) => {
		//	Skip (never fail) unless a usable pnpm is present. Guard inside the
		//	body rather than via the `{ skip }` option: passing that option with a
		//	null value still marks the test skipped in node:test.
		if( pnpmSkipReason ){ t.skip( pnpmSkipReason ); return; }

		const root                = buildWorkspaceFixture();
		const priorLambdaPkgDir   = process.env.LAMBDA_PACKAGE_DIR;

		//	Registered right after the fixture exists so it cleans up on every
		//	exit path — pass, skip, or thrown assertion.
		t.after( () => {
			if( priorLambdaPkgDir === undefined )	delete process.env.LAMBDA_PACKAGE_DIR;
			else									process.env.LAMBDA_PACKAGE_DIR = priorLambdaPkgDir;
			rmSync( root, { recursive: true, force: true } );
		});

		//	Real install. The graph is pure workspace deps (no registry packages),
		//	so this needs no network. `--no-frozen-lockfile` is defensive: the
		//	fixture ships no lockfile, so an ambient frozen-lockfile setting can't
		//	turn this into an error. `timeout` prevents a wedged pnpm from hanging
		//	the runner. If install still can't complete (sandboxed / offline),
		//	SKIP rather than fail — the test is opportunistic.
		try {
			execFileSync( 'pnpm', [ 'install', '--no-frozen-lockfile' ], {
				cwd:     root,
				stdio:   'ignore',
				shell:   RUN_ON_WINDOWS_SHELL,
				timeout: PNPM_TIMEOUT_MS,
			});
		}
		catch( error ){
			t.skip( `pnpm install did not complete in this environment: ${error.message}` );
			return;
		}

		//	Point the tool at the app package and run the REAL build. `pnpm` on PATH
		//	is invoked by the tool with the v0.0.5 inject+hoisted deploy flags.
		process.env.LAMBDA_PACKAGE_DIR = join( root, 'app' );
		const { default: Lambda } = await import( '../src/Lambda/index.js' );
		const lambda = new Lambda({
			client:                   { send: async () => ({ $metadata: { httpStatusCode: 200 } }) },
			waitUntilFunctionUpdated: async () => ({ state: 'SUCCESS' }),
		});

		await lambda.build();

		const bundle = join( root, '.node-aws-lambda', 'generated', 'app-fn', 'bundle' );
		const libDir = join( bundle, 'node_modules', '@scope', 'lib' );
		const twoDir = join( bundle, 'node_modules', '@scope', 'two' );

		//	THE load-bearing assertions: direct AND transitive workspace deps are
		//	present as REAL directories, and the whole bundle is symlink-free — the
		//	only layout AWS Lambda's runtime can traverse. (Verified to fail on the
		//	pre-v0.0.5 symlinked layout.)
		assert.ok( existsSync( libDir ), 'bundle should contain @scope/lib' );
		assert.ok( existsSync( twoDir ), 'bundle should contain transitive @scope/two' );
		assert.equal(
			lstatSync( libDir ).isSymbolicLink(), false,
			'@scope/lib must be a real directory, not a symlink'
		);
		assert.equal(
			lstatSync( twoDir ).isSymbolicLink(), false,
			'transitive @scope/two must be a real directory, not a symlink'
		);
		//	`=== 0` is correct because the fixture has no bin-providing deps (a
		//	`bin` would add `node_modules/.bin/*` symlinks). Keep the fixture
		//	bin-free, or narrow this to the @scope subtree, if it is ever expanded.
		assert.equal( countSymlinks( bundle ), 0, 'the hoisted bundle must contain no symlinks' );

		//	Secondary smoke check: the built handler imports and its export chain
		//	flows through. NOTE this is NOT a Lambda-resolvability proof — local
		//	Node follows symlinks that AWS Lambda's runtime does not, so this
		//	passes even on a broken symlinked bundle. The real-dir / zero-symlink
		//	assertions above are what characterize a deployable bundle.
		//	pathToFileURL so the absolute path imports on Windows too (a raw
		//	drive-letter path is rejected as an unsupported URL scheme).
		const handlerModule = await import( pathToFileURL( join( bundle, 'index.js' ) ).href );
		assert.deepEqual( await handlerModule.handler(), { v: 42, w: 7 } );
	}
);
