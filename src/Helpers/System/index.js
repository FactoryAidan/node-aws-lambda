/**
 *	System-call wrappers with full-word names.
 *
 *	Domain code inside `src/Lambda/`, `src/Cli/`, `src/Helpers/Config/`, etc.
 *	calls these helpers rather than importing `node:fs` or `node:child_process`
 *	directly. The wrappers are intentionally thin so mocks in tests are simple.
 */
import {
	cpSync,
	existsSync,
	mkdtempSync,
	mkdirSync,
	copyFileSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';


/**
 *	Delete a directory and everything inside it. No-op if the path does not exist.
 *	@param {string} path
 */
export function removeDirectoryRecursively( path ){
	rmSync( path, { recursive: true, force: true } );
}


/**
 *	Create a directory (and any missing parents). No-op if it already exists.
 *	@param {string} path
 */
export function ensureDirectoryExists( path ){
	mkdirSync( path, { recursive: true } );
}

/**
 *	Copy a file, replacing the destination if it already exists.
 *	@param {string} source
 *	@param {string} destination
 */
export function copyFile( source, destination ){
	copyFileSync( source, destination );
}


/**
 *	Copy a file or directory recursively, replacing the destination if needed.
 *
 *	`verbatimSymlinks` copies symlinks byte-for-byte instead of letting cpSync
 *	resolve them to absolute paths rooted in `source`. The pnpm workspace deploy
 *	stages into an OS temp dir that is deleted right after this copy; without
 *	verbatim, any relative in-store symlink would be rewritten to the
 *	soon-deleted staging path and then stripped as broken. The hoisted deploy
 *	flags mean the tree is normally symlink-free anyway, so this is defensive:
 *	it keeps the copy faithful for any residual links a complex dependency graph
 *	leaves behind.
 *
 *	@param {string} source
 *	@param {string} destination
 */
export function copyPathRecursively( source, destination ){
	cpSync( source, destination, { recursive: true, force: true, verbatimSymlinks: true } );
}


/**
 *	Rename a file or directory.
 *	@param {string} source
 *	@param {string} destination
 */
export function renamePath( source, destination ){
	renameSync( source, destination );
}


/**
 *	Create a unique temporary directory.
 *	@param {string} prefix
 *	@return {string}
 */
export function createTemporaryDirectory( prefix ){
	return mkdtempSync( join( tmpdir(), prefix ) );
}

/**
 *	List directory entry names.
 *	@param {string} path
 *	@return {string[]}
 */
export function listDirectoryEntries( path ){
	return readdirSync( path );
}


/**
 *	Return true when a file or directory exists at the given path.
 *	@param {string} path
 *	@return {boolean}
 */
export function doesPathExist( path ){
	return existsSync( path );
}


/**
 *	Read a file as UTF-8 text.
 *	@param {string} path
 *	@return {string}
 */
export function readFileAsText( path ){
	return readFileSync( path, 'utf8' );
}


/**
 *	Write UTF-8 text to a file (overwriting if it already exists).
 *	@param {string} path
 *	@param {string} contents
 */
export function writeTextToFile( path, contents ){
	writeFileSync( path, contents, 'utf8' );
}


/**
 *	Execute a command synchronously, inheriting stdio by default so the user
 *	sees build output in real time. Callers pass arguments as an array so paths
 *	with spaces do not depend on hand-written shell quoting. Windows uses a
 *	shell so npm/pnpm `.cmd` launchers work.
 *
 *	@param {string} command
 *	@param {string[]} [args]
 *	@param {Object} [options]
 *	@param {string} [options.workingDirectory]
 *	@param {Object} [options.environmentVariables] - Defaults to `process.env`.
 *	@param {boolean} [options.inheritStandardIo] - Defaults to `true`.
 */
export function executeCommand( command, args = [], {
	workingDirectory,
	environmentVariables,
	inheritStandardIo = true,
} = {} ){
	execFileSync( command, args, {
		cwd:   workingDirectory,
		env:   environmentVariables ?? process.env,
		shell: process.platform === 'win32',
		stdio: inheritStandardIo ? 'inherit' : 'pipe',
	});
}


export default {
	removeDirectoryRecursively,
	ensureDirectoryExists,
	createTemporaryDirectory,
	copyFile,
	copyPathRecursively,
	renamePath,
	listDirectoryEntries,
	doesPathExist,
	readFileAsText,
	writeTextToFile,
	executeCommand,
};
