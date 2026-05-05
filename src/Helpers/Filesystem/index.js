import * as FS from 'fs';
import { join, sep } from 'node:path';
import { removeDirectoryRecursively } from '../System/index.js';

export function listRecursive(start_path='.',ignore_patterns){
	const file_list	=	[];

	let entries;
	try{
		entries	=	FS.readdirSync(start_path);
	}catch( error ){
		console.warn( `⚠️  Skipping unreadable directory: ${start_path} (${error.code || error.message})` );
		return file_list;
	}

	entries.forEach(function(filename){

		//	Skip ignored filename patterns.
		const is_file_ignored = ignore_patterns.some(function(pattern){
			const regex = new RegExp(pattern);
			return regex.test(filename);
		});
		if( is_file_ignored )	return;

		const pathfilename	=	[start_path,filename].join('/');

		//	Follow symlinks (preserves historical zip behaviour) but tolerate
		//	the ones that are broken. pnpm's virtual store can leave dangling
		//	symlinks during/after `pnpm deploy`; one broken link shouldn't
		//	abort the whole listing.
		let stat;
		try{
			stat	=	FS.statSync(pathfilename);
		}catch( error ){
			console.warn( `⚠️  Skipping unstatable entry: ${pathfilename} (${error.code || error.message})` );
			return;
		}

		if( stat && stat.isDirectory() ){
			file_list.push( ...listRecursive(pathfilename,ignore_patterns) );
		}else{
			file_list.push(pathfilename);
		}//ifelse

	});//forEach
	return file_list;
}//func

//	Reference(s)
//	-	https://stackoverflow.com/questions/5827612/node-js-fs-readdir-recursive-directory-search


/**
 *	Recursively walk `directoryPath` and remove every entry whose basename
 *	matches any of the supplied regex pattern strings. Directory matches are
 *	removed as a whole subtree (no descent). File matches are unlinked.
 *	Non-matching real directories are descended into.
 *
 *	Mirrors the basename-match semantics of `listRecursive` so the same
 *	pattern list drives both stages (prune-on-disk and zip-time filter).
 *
 *	Symlink safety:
 *		-	Uses `lstatSync` so we never follow a symlink. This is essential
 *			because `pnpm deploy --prod` produces trees under
 *			`node_modules/.pnpm/node_modules/...` that are rife with symlinks,
 *			some of which can be broken / self-referential / circular
 *			depending on how pnpm was invoked.
 *		-	A symlink whose basename matches a pattern is `unlinkSync`'d
 *			(removes the link itself, never its target).
 *		-	A symlink that doesn't match is left alone and not descended
 *			into.
 *		-	Any stat / readdir failure on an individual entry is swallowed
 *			so one broken link cannot abort a whole build. These are logged
 *			as warnings so they're visible but not fatal.
 *
 *	@param {string}   directoryPath
 *	@param {string[]} patternStrings - JS regex source strings.
 */
export function pruneDirectoryRecursively( directoryPath, patternStrings ){
	const compiledPatterns = patternStrings.map(function( source ){ return new RegExp( source ); });
	walk( directoryPath );

	function walk( currentDir ){
		let entries;
		try{
			entries = FS.readdirSync( currentDir );
		}catch( error ){
			console.warn( `⚠️  Skipping unreadable directory during prune: ${currentDir} (${error.code || error.message})` );
			return;
		}

		for( const entryName of entries ){
			const fullPath  = join( currentDir, entryName );
			const isMatched = compiledPatterns.some(function( pattern ){ return pattern.test( entryName ); });

			let stats;
			try{
				stats = FS.lstatSync( fullPath );	//	lstat = do NOT follow symlinks
			}catch( error ){
				//	Stale / broken entry - skip it whether matched or not.
				console.warn( `⚠️  Skipping unstatable entry during prune: ${fullPath} (${error.code || error.message})` );
				continue;
			}

			const isSymbolicLink = stats.isSymbolicLink();
			const isDirectory    = !isSymbolicLink && stats.isDirectory();

			if( isMatched ){
				try{
					if( isDirectory )	removeDirectoryRecursively( fullPath );
					else				FS.unlinkSync( fullPath );	//	works for files AND symlinks
				}catch( error ){
					console.warn( `⚠️  Failed to remove ${fullPath} during prune (${error.code || error.message})` );
				}
				continue;
			}

			//	Only descend into real directories. Never traverse a symlink
			//	- it could point outside the tree, be broken, or loop.
			if( isDirectory ){
				walk( fullPath );
			}
		}
	}
}


/**
 *	Remove any symlinks inside `containingDirectory` whose resolved real path
 *	escapes `containingDirectory`.
 *
 *	Why this exists:
 *		`pnpm deploy --prod <bundle>` produces a virtual store at
 *		`<bundle>/node_modules/.pnpm/`. Inside `.pnpm/node_modules/` pnpm
 *		places a self-referential symlink for the deployed package itself
 *		(e.g. `<packageName> -> ../../../../..`), which resolves back to
 *		the *source* package directory on disk. If generated artifacts live
 *		inside that source directory, the source can contain another generated
 *		bundle with the same self-reference, so any tool that walks the tree
 *		(a subsequent `pnpm install`, an IDE indexer, `find`, etc.) can recurse
 *		forever until it hits `ENAMETOOLONG`.
 *
 *		We cannot ask pnpm not to create the link (it's part of the
 *		virtual store contract), and we don't need it in the deployed
 *		zip, so we strip it at build time. We intentionally only remove
 *		links that *escape* the bundle — in-bundle symlinks (the ones
 *		that make `require('mysql2')` etc. work) are preserved.
 *
 *	Broken symlinks are also removed: a link that cannot be resolved is
 *	never useful in a deploy bundle and left in place would confuse zip
 *	tools.
 *
 *	@param {string} containingDirectory - Absolute path. All symlinks
 *		found underneath this directory are evaluated for escape.
 */
export function removeSymlinksEscapingDirectory( containingDirectory ){
	let containingRealPath;
	try{
		containingRealPath = FS.realpathSync( containingDirectory );
	}catch( error ){
		console.warn( `⚠️  Cannot resolve real path of ${containingDirectory}; skipping escape-symlink cleanup (${error.code || error.message})` );
		return;
	}
	const containingPrefix = containingRealPath.endsWith( sep )
		? containingRealPath
		: containingRealPath + sep;

	walk( containingDirectory );

	function walk( currentDir ){
		let entries;
		try{
			entries = FS.readdirSync( currentDir );
		}catch( error ){
			console.warn( `⚠️  Skipping unreadable directory during escape-symlink scan: ${currentDir} (${error.code || error.message})` );
			return;
		}

		for( const entryName of entries ){
			const fullPath = join( currentDir, entryName );

			let stats;
			try{
				stats = FS.lstatSync( fullPath );
			}catch( error ){
				console.warn( `⚠️  Skipping unstatable entry during escape-symlink scan: ${fullPath} (${error.code || error.message})` );
				continue;
			}

			if( stats.isSymbolicLink() ){
				let resolvedTarget;
				try{
					resolvedTarget = FS.realpathSync( fullPath );
				}catch( _ ){
					//	Broken symlink: unlink it outright. It can only cause
					//	confusion for later tools (zip, find, pnpm walk, ...).
					try{
						FS.unlinkSync( fullPath );
						console.log( `\t... removed broken symlink: ${fullPath}` );
					}catch( error ){
						console.warn( `⚠️  Failed to remove broken symlink ${fullPath} (${error.code || error.message})` );
					}
					continue;
				}

				const isInside = resolvedTarget === containingRealPath
					|| resolvedTarget.startsWith( containingPrefix );

				if( !isInside ){
					try{
						FS.unlinkSync( fullPath );
						console.log( `\t... removed escaping symlink: ${fullPath} -> ${resolvedTarget}` );
					}catch( error ){
						console.warn( `⚠️  Failed to remove escaping symlink ${fullPath} (${error.code || error.message})` );
					}
				}
				//	Never descend through a symlink either way.
				continue;
			}

			if( stats.isDirectory() ){
				walk( fullPath );
			}
		}
	}
}
