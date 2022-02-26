export const indexJs = `
import https from 'https';

export const handler = async (event,context) => {

	console.log('🚦 Test Starting');

	const result = await new Promise(function(resolve,reject){
		https.get('https://www.google.com/', (resp) => {

			console.log("\t",'... HTTP Status:',resp.statusCode);
		
			let data = '';

			// A chunk of data has been received.
			resp.on('data', (chunk) => {
				data += chunk;
			});

			// The whole response has been received. Print out the result.
			resp.on('end', () => {
				console.log("\t",'... body:',data.slice(0,50));
				resolve(data);
			});

		}).on("error", (err) => {
			console.log("Error: " + err.message);
			reject(err.message);
		});
	});
	
	console.log('🛑 Test Stopping');
	
	const response = {
		statusCode: 200,
		body: JSON.stringify('Hello from Lambda!'),
	};
	return response;

};//handler
`.trim();

export const contextJson = `
{
    
}
`.trim();

export const eventJson = `
{
    "example": "event"
}
`.trim();

export const dotEnv = `
########################
# IAM User Credentials #
########################
AWS_ACCESS_KEY_ID=YOUR_20_CHARACTER_ID
AWS_SECRET_ACCESS_KEY=YOUR_40_CHARACTER_KEY

############
# DEFAULTS #
############
AWS_REGION=us-east-2

####################
# LAMBDA SPECIFICS #
####################
AWS_LAMBDA_NAME=test_internet_subnet
AWS_LAMBDA_SOURCE_DIR=./tests
AWS_LAMBDA_IGNORE_SOURCE_PATTERNS=.DS_store,.env,.git,local.*
`.trim();

export const dotEnvLambda = `
TEST_ENV_KEY=test-env-value
`.trim();

export default {
    indexJs,
    contextJson,
    eventJson,
    dotEnv,
    dotEnvLambda,
};
