import {listRecursive} from '../Filesystem/index.js';
import AdmZip from 'adm-zip';
import { dirname, relative } from 'node:path';

export default class {

	static from(
		given_directory	=	'./',
		ignore_patterns	=	['.env','.git','.lambda']
	){
		//	Get File List
		const file_list	=	listRecursive(given_directory,ignore_patterns);

		//	Zip
		console.log('🗜 Compressing files into .zip');
		const zip		=	new AdmZip;
		file_list.forEach(function(pathfilename){
			const archivePath = relative( given_directory, pathfilename );
			const path_only = dirname( archivePath );
			zip.addLocalFile(pathfilename, path_only === '.' ? '' : path_only);
		});

		console.log("\t",'... zipped ✅');

		return zip;
	}

};
