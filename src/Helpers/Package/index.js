import { dirname, join } from 'node:path';

import { doesPathExist } from '../System/index.js';


/**
 *	Resolve the "package directory" for a node-aws-lambda invocation.
 *
 *	Resolution order (first hit wins):
 *		1.	`process.env.LAMBDA_PACKAGE_DIR`		-	explicit override
 *		2.	`dirname(process.env.npm_package_json)`	-	set by npm/yarn and sometimes pnpm
 *		3.	walk up from `process.cwd()` to nearest package.json
 *		4.	`process.env.INIT_CWD`				-	last-resort fallback for lifecycle contexts (npm install, etc.)
 *		5.	`process.cwd()`					-	final fallback
 *
 *	`cwd` walk-up is ranked above `INIT_CWD` because `INIT_CWD` is the
 *	directory where the user invoked their package manager - for
 *	`pnpm --filter <pkg> run …` that is the workspace root (which has its own
 *	package.json) rather than the target package. Trusting it there silently
 *	resolves the wrong package.
 *
 *	Not cached; each call re-reads env and cwd. This matters for tests that
 *	create multiple temp package dirs inside a single process, and it's cheap
 *	enough (all existsSync checks) for the tool's runtime path too.
 *
 *	@return {string}
 */
export function resolvePackageDir(){

	if( process.env.LAMBDA_PACKAGE_DIR && doesPathExist( join( process.env.LAMBDA_PACKAGE_DIR, 'package.json' ) ) ){
		return process.env.LAMBDA_PACKAGE_DIR;
	}

	if( process.env.npm_package_json && doesPathExist( process.env.npm_package_json ) ){
		return dirname( process.env.npm_package_json );
	}

	let dir = process.cwd();
	for( ; ; ){
		if( doesPathExist( join( dir, 'package.json' ) ) )	return dir;
		const parent = dirname( dir );
		if( parent === dir )	break;
		dir = parent;
	}

	if( process.env.INIT_CWD && doesPathExist( join( process.env.INIT_CWD, 'package.json' ) ) ){
		return process.env.INIT_CWD;
	}

	return process.cwd();
}


export default {
	resolvePackageDir,
};
