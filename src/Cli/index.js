import yargs from 'yargs';
import {hideBin} from 'yargs/helpers';
const argv	=	yargs( hideBin(process.argv) ).argv;

import Lambda from '../Lambda/index.js';

switch( argv.do ){
	case 'deploy':
		console.log('🎬 Starting Lambda Function Update...');
		Lambda.deploy().then(response=>{
			console.log('🏁 Lambda Update Function Complete.');
		});
		break;
	case 'execute':
		console.log('🎬 Starting Lambda Function Execution...');
		Lambda.execute().then(response=>{
			console.log('🏁 Lambda Function Execution Complete.');
		});
		break;
	case 'setupLocal':
		console.log('👷 Initial setup of local Lambda Function files...');
		Lambda.setupLocal().then(response=>{
			console.log('🏁 Lambda Function local setup complete.');
		});
		break;
	default:
		console.log("🚨 Whoops! Acceptable '--do' values are: deploy|execute|setupLocal");
}//switch
