import chalk from 'chalk';
import yargs from 'yargs';
import {hideBin} from 'yargs/helpers';
const acceptableDoArgumentValues = [
	'deploy-all',
	'deploy-code',
	'deploy-configuration',
	'execute',
	'setup-local',
];
const argv	=	yargs( hideBin(process.argv) ).options({
	'do': {
		alias: undefined,
		demandOption: true,
		default: undefined,
		describe: "THE COMMAND",
		type: 'string',
		choices: acceptableDoArgumentValues,
	},
	'verbose': {
		alias: 'v',
		demandOption: false,
		default: 'false',
		describe: 'Local execution of Lambda gives verbose output',
		type: 'boolean',
	},
	'testEventFileLocation': {
		alias: undefined,
		demandOption: false,
		default: undefined,
		describe: 'Location of a .json file injected into your handler as argument #1 (event)',
		type: 'string',
	},
	'testContextFileLocation': {
		alias: undefined,
		demandOption: false,
		default: undefined,
		describe: 'Location of a .json file injected into your handler as argument #2 (context)',
		type: 'string',
	}
}).argv;

import Setup from '../Setup/index.js';
import Lambda from '../Lambda/index.js';



switch( argv.do ){
	case 'deploy-all':
		console.log('🎬 Cloud ƛFunction update started...');
		Lambda.deploy().then(response=>{
			console.log('🏁 Cloud ƛFunction update complete.');
		});
		break;
	case 'deploy-code':
		console.log('🎬 Cloud ƛFunction update started...');
		Lambda.deployCode().then(response=>{
			console.log('🏁 Cloud ƛFunction update complete.');
		});
		break;
	case 'deploy-configuration':
		console.log('🎬 Cloud ƛFunction update started...');
		Lambda.deployConfiguration().then(response=>{
			console.log('🏁 Cloud ƛFunction update complete.');
		});
		break;
	case 'execute':
		const started_at = Date.now();
		console.log(chalk.bold('🎬 Local ƛFunction execution started...\n'));
		console.log(chalk.dim.cyan('⬇️	Log Output (below)	⬇️\n'));
		Lambda.execute({
			testEventFileLocation: argv.testEventFileLocation,
			testContextFileLocation: argv.testContextFileLocation,
			verbose: argv.verbose,
		}).then(response=>{
			console.log(chalk.dim.cyan('\n⬆️	Log Output (above)	⬆️'));
			const ended_at = Date.now();
			const elapsed_ms = ended_at - started_at;
			console.log(chalk.dim.green('👇	Return Value (below)	👇\n'));
			console.log(response);
			console.log(chalk.dim.green('\n☝️	Return Value (above)	☝️\n'));
			console.log(chalk.bold(`🏁 Local ƛFunction execution complete in '${chalk.bold.blue(elapsed_ms)} ms' .`));
		});
		break;
	case 'setup-local':
		console.log('⚙️ Local Environment setup started...');
		Setup.local().then(response=>{
			console.log('🏁 Local Environment setup complete.');
		});
		break;
	default:
		console.log(`🚨 Whoops! Acceptable '--do' values are: ${acceptableDoArgumentValues.join('|')}`);
}//switch
