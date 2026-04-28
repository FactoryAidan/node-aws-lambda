import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
	doesPathExist,
	ensureDirectoryExists,
	readFileAsText,
	writeTextToFile,
} from '../Helpers/System/index.js';


/**
 *	Files and directories scaffolded by `--do=setup-local`. Paths are relative
 *	to `process.cwd()` (which is the Lambda package directory when invoked as
 *	an npm/pnpm script).
 */
const DIRECTORIES_TO_CREATE = [
	'.lambda',
	'.lambda/test_data',
	'.node-aws-lambda',
	'src',
];

const FILES_TO_CREATE = [
	'.env.example',
	'.lambda/.env.deployed.example',
	'.lambda/.env.local.example',
	'.lambda/README.md',
	'.lambda/config.json',
	'.lambda/test_data/context.json',
	'.lambda/test_data/event.json',
	'.node-aws-lambda/config.json',
	'src/index.js',
];


class Setup {

	static from(){
		return new Setup();
	}

	async local(){
		for( const directory of DIRECTORIES_TO_CREATE ){
			this.#createDirectory( directory );
		}
		for( const file of FILES_TO_CREATE ){
			this.#writeFile( file );
		}
	}

	#writeFile( relativeFilePath ){
		const moduleDirectory = this.#getModuleDirectoryAsAbsolutePath();
		const sourcePath      = join( moduleDirectory, 'Content', relativeFilePath );

		if( doesPathExist( relativeFilePath ) ){
			console.log( "\t", `🙅 📄 File Exists Already. Will not overwrite: ${relativeFilePath}` );
			return;
		}

		try {
			const contents = readFileAsText( sourcePath );
			writeTextToFile( relativeFilePath, contents );
			console.log( "\t", `✅ Created local file: ${relativeFilePath}` );
		}
		catch( error ){
			console.error( `Failed to create ${relativeFilePath}:`, error );
		}
	}

	#createDirectory( relativeDirectoryPath ){
		if( doesPathExist( relativeDirectoryPath ) ){
			console.log( "\t", `🙅 📁 Directory Exists Already: ${relativeDirectoryPath}` );
			return;
		}
		ensureDirectoryExists( relativeDirectoryPath );
		console.log( "\t", `✅ Created local directory: ${relativeDirectoryPath}` );
	}

	#getModuleDirectoryAsAbsolutePath(){
		return dirname( fileURLToPath( import.meta.url ) );
	}

}


export default Setup.from();
