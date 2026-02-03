import Zip from '../../src/Helpers/Zip/index.js';
import { listRecursive } from '../../src/Helpers/Filesystem/index.js';

const source_directory	=	'./tests/zip/sample_directory';
const ignore_patterns	=	[
	'.env',
	'.git',
	'.lambda\\\\',
];

// const zip = Zip.from(source_directory, ignore_patterns, true);
console.log( listRecursive(source_directory, ignore_patterns) );
