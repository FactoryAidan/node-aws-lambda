import Lambda from '../../src/Lambda/index.js';
// Lambda.deploy();

// import {handler} from './handler.js';
// import event from './example.event.json' with {type:'json'};
// import context from './example.context.json' with {type:'json'};

// handler(event,context);

Lambda
    .setConfigValue('Handler','tests/handler.handler')
    .execute({
		testEventFileLocation: './tests/example.event.json',
		testContextFileLocation: './tests/example.context.json',
		verbose: false,
	})
;
