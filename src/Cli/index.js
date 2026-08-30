import chalk from 'chalk';
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import dotenv from 'dotenv';

import { findNearestRootEnvFile } from '../Helpers/Config/index.js';
import { resolvePackageDir } from '../Helpers/Package/index.js';
import { ExpectedError } from '../Helpers/Errors/index.js';


//	Kebab-case only. No camelCase aliases. Unknown values error out.
const acceptableDoArgumentValues = [
	'build',
	'compare-policy',
	'deploy-all',
	'deploy-code',
	'deploy-configuration',
	'deploy-policy',
	'deploy-variables',
	'execute',
	'fetch-variables',
	'setup-local',
];


const argv = yargs( hideBin(process.argv) ).options({
	'do': {
		demandOption: true,
		describe:     "The operation to perform.",
		type:         'string',
		choices:      acceptableDoArgumentValues,
	},
	'verbose': {
		alias:        'v',
		demandOption: false,
		default:      false,
		describe:     'Verbose output during local execution.',
		type:         'boolean',
	},
}).strict().argv;


//	-----------------------------
//	Deploy-time AWS IAM credentials: walk up from packageDir to find the
//	nearest `.env` and load it into process.env. The AWS SDK's default
//	credential provider chain (env vars, shared credentials file, IAM role,
//	SSO) picks up values from process.env. Silent when no `.env` is found;
//	the SDK will then fall through to its other credential sources.
//	-----------------------------
const nearestRootEnvFile = findNearestRootEnvFile( resolvePackageDir() );
if( nearestRootEnvFile ){
	dotenv.config({ path: nearestRootEnvFile, quiet: true });
}


const { default: Setup }  = await import( '../Setup/index.js' );
const { default: Lambda } = await import( '../Lambda/index.js' );

//	Lambda's constructor loads both required config files; that must only
//	happen for operations that actually need them. `setup-local` scaffolds
//	a fresh package where those files DON'T yet exist, so skip instantiation.
function lambdaInstance(){
	return new Lambda();
}


try {
	switch( argv.do ){
		case 'compare-policy': {
			const lambda = lambdaInstance();
			console.log( chalk.bold('🎬 Cloud ƛFunction resource-policy comparison started...') );
			await lambda.comparePolicy();
			console.log( chalk.bold('🏁 Cloud ƛFunction resource-policy comparison complete.') );
			break;
		}

		case 'build': {
			const lambda = lambdaInstance();
			console.log( chalk.bold('🔨 Building Lambda bundle...') );
			await lambda.build();
			console.log( chalk.bold('🏁 Build complete.') );
			break;
		}

		case 'deploy-all': {
			const lambda = lambdaInstance();
			console.log('🎬 Cloud ƛFunction update started...');
			await lambda.deployAll();
			console.log('🏁 Cloud ƛFunction update complete.');
			break;
		}

		case 'deploy-code': {
			const lambda = lambdaInstance();
			console.log('🎬 Cloud ƛFunction code update started...');
			await lambda.deployCode();
			console.log('🏁 Cloud ƛFunction code update complete.');
			break;
		}

		case 'deploy-configuration': {
			const lambda = lambdaInstance();
			console.log('🎬 Cloud ƛFunction configuration update started...');
			await lambda.deployConfiguration();
			console.log('🏁 Cloud ƛFunction configuration update complete.');
			break;
		}

		case 'deploy-policy': {
			const lambda = lambdaInstance();
			console.log( chalk.bold('🎬 Cloud ƛFunction resource-policy update started...') );
			await lambda.deployPolicy();
			console.log( chalk.bold('🏁 Cloud ƛFunction resource-policy update complete.') );
			break;
		}

		case 'deploy-variables': {
			const lambda = lambdaInstance();
			console.log( chalk.bold('🎬 Cloud ƛFunction Environment.Variables update started...') );
			await lambda.deployVariables();
			console.log( chalk.bold('🏁 Cloud ƛFunction Environment.Variables update complete.') );
			break;
		}

		case 'execute': {
			const lambda = lambdaInstance();
			const started_at = Date.now();
			console.log( chalk.bold('🎬 Local ƛFunction execution started...\n') );
			console.log( chalk.dim.cyan('⬇️\tLog Output (below)\t⬇️\n') );
			const response = await lambda.execute({ verbose: argv.verbose });
			console.log( chalk.dim.cyan('\n⬆️\tLog Output (above)\t⬆️') );
			const elapsed_ms = Date.now() - started_at;
			console.log( chalk.dim.green('👇\tReturn Value (below)\t👇\n') );
			console.log( response );
			console.log( chalk.dim.green('\n☝️\tReturn Value (above)\t☝️\n') );
			console.log( chalk.bold(`🏁 Local ƛFunction execution complete in '${chalk.bold.blue(elapsed_ms)} ms'.`) );
			break;
		}

		case 'fetch-variables': {
			const lambda = lambdaInstance();
			console.log( chalk.bold('🎬 Cloud ƛFunction Environment.Variables fetch started...') );
			await lambda.fetchVariables();
			console.log( chalk.bold('🏁 Cloud ƛFunction Environment.Variables fetch complete.') );
			break;
		}

		case 'setup-local':
			console.log('⚙️ Local Environment setup started...');
			await Setup.local();
			console.log('🏁 Local Environment setup complete.');
			break;

		default:
			//	Unreachable - yargs's `choices` validation rejects unknown values,
			//	but keep the branch as a defensive default.
			console.log( `🚨 Acceptable '--do' values are: ${acceptableDoArgumentValues.join('|')}` );
			process.exit( 1 );
	}
}
catch( error ){
	//	Quiet by default: print only the message so the terminal stays readable
	//	for the cases users hit most (missing config, missing creds, AWS API
	//	rejections, etc.). `--verbose` shows the full stack for debugging.
	//	ExpectedError keeps its marker value for tests and callers, but we no
	//	longer branch on it here - every error flavour gets the same treatment.
	if( argv.verbose ){
		console.error( chalk.red( error.stack ?? String( error ) ) );
	}
	else {
		const name = error instanceof ExpectedError ? '' : `${error.name ?? 'Error'}: `;
		console.error( chalk.red( `❌  ${name}${error.message}` ) );

		const hint = hintFor( error );
		if( hint ){
			console.error();
			console.error( hint );
		}

		console.error();
		console.error( chalk.dim( '   (re-run with --verbose for a full stack trace)' ) );
	}
	process.exit( 1 );
}


/**
 *	Return a multi-line operator hint for errors with well-known causes and
 *	well-known fixes. Null for errors where the message alone is enough.
 *
 *	@param {Error} error
 *	@return {string|null}
 */
function hintFor( error ){
	if( isCredentialsError( error ) )	return credentialsHint();
	return null;
}


function isCredentialsError( error ){
	if( !error )	return false;
	if( error.name === 'CredentialsProviderError' )	return true;
	if( error.name === 'CredentialsError' )	return true;
	return typeof error.message === 'string'
		&& /could not load credentials|credentials/i.test( error.message )
		&& /provider|expired|invalid|missing/i.test( error.message );
}


function credentialsHint(){
	const envStatus = nearestRootEnvFile
		? chalk.green( `     ✔  Loaded ${nearestRootEnvFile}` )
			+ chalk.dim( ' (values present there did not satisfy the SDK)' )
		: chalk.yellow( `     ✘  No .env file was found walking up from the package directory to $HOME.` );

	const lines = [
		chalk.bold( '   node-aws-lambda needs AWS credentials to call the Lambda API.' ),
		'',
		chalk.bold( '   Deploy-time `.env` discovery (walk-up from package dir, stops at $HOME):' ),
		envStatus,
		'',
		chalk.bold( '   Options to provide credentials:' ),
		`     1. ${chalk.cyan( 'Populate a `.env` at the repo root' )} (or anywhere between the package dir and $HOME):`,
		chalk.dim( '            AWS_ACCESS_KEY_ID=...' ),
		chalk.dim( '            AWS_SECRET_ACCESS_KEY=...' ),
		chalk.dim( '            AWS_SESSION_TOKEN=...         (only when using short-lived creds)' ),
		chalk.dim( '            AWS_REGION=us-east-2' ),
		chalk.dim( '        See `.env.example` at the repo root for a template.' ),
		'',
		`     2. Use a named profile: ${chalk.cyan( 'export AWS_PROFILE=<name>' )} (reads ~/.aws/credentials).`,
		'',
		`     3. Any other source in the AWS SDK default credential chain`,
		chalk.dim( '        (IAM role, SSO, shared config, process credentials, etc.).' ),
	];

	return lines.join( '\n' );
}
