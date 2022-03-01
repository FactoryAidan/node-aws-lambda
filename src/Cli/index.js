import yargs from 'yargs';
import {hideBin} from 'yargs/helpers';
const argv	=	yargs( hideBin(process.argv) ).argv;

import Setup from '../Setup/index.js';
import Lambda from '../Lambda/index.js';

const acceptableDoArgumentValues = [
	'deploy',
	'deployCode',
	'deployConfiguration',
	'execute',
	'setupLocal',
];

switch( argv.do ){
	case 'deploy':
		console.log('🎬 Starting Lambda Function Update...');
		Lambda.deploy().then(response=>{
			console.log('🏁 Lambda Update Function Complete.');
		});
		break;
	case 'deployCode':
		console.log('🎬 Cloud🌥 ƛ Function update started...');
		Lambda.deployCode().then(response=>{
			console.log('🏁 Cloud🌥 ƛ Function update complete.');
		});
		break;
	case 'deployConfiguration':
		console.log('🎬 Cloud🌥 ƛ Function update started...');
		Lambda.deployConfiguration().then(response=>{
			console.log('🏁 Cloud🌥 ƛ Function update complete.');
		});
		break;
	case 'execute':
		console.log('🎬 Local ƛ Function execution started...');
		Lambda.execute().then(response=>{
			console.log('🏁 Local ƛ Function execution complete.');
		});
		break;
	case 'setupLocal':
		console.log('⚙️ Local Environment setup started...');
		Setup.local().then(response=>{
			console.log('🏁 Local Environment setup complete.');
		});
		break;
	default:
		console.log(`🚨 Whoops! Acceptable '--do' values are: ${acceptableDoArgumentValues.join('|')}`);
}//switch
