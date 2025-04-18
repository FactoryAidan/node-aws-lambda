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
		console.log('🎬 Cloud ƛFunction update started...');
		Lambda.deploy().then(response=>{
			console.log('🏁 Cloud ƛFunction update complete.');
		});
		break;
	case 'deployCode':
		console.log('🎬 Cloud ƛFunction update started...');
		Lambda.deployCode().then(response=>{
			console.log('🏁 Cloud ƛFunction update complete.');
		});
		break;
	case 'deployConfiguration':
		console.log('🎬 Cloud ƛFunction update started...');
		Lambda.deployConfiguration().then(response=>{
			console.log('🏁 Cloud ƛFunction update complete.');
		});
		break;
	case 'execute':
		const started_at = Date.now();
		console.log('🎬 Local ƛFunction execution started...');
		console.log('⬇️	Log Output (below)	⬇️');
		Lambda.execute({
			testEventFileLocation: argv.testEventFileLocation,
			testContextFileLocation: argv.testContextFileLocation,
			verbose: argv.verbose,
		}).then(response=>{
			console.log('⬆️	Log Output (above)	⬆️');
			const ended_at = Date.now();
			const elapsed_ms = ended_at - started_at;
			console.log('👇	Return Value (below)	👇');
			console.log(response);
			console.log('☝️	Return Value (above)	☝️');
			console.log(`🏁 Local ƛFunction execution complete in '${elapsed_ms} ms' .`);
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
