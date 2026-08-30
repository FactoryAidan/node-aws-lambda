/**
 *	Resource-based policy tests.
 *
 *	Covers the pure layer that `--do=deploy-policy` / `--do=compare-policy` rest on:
 *		1.	`${...}` interpolation (forward only - there is no inverse).
 *		2.	`.lambda/policy.json` validation rules.
 *		3.	Translation of a live AWS statement into comparable terms.
 *		4.	Diffing, including the identical-means-no-write property.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
	buildInterpolationVariables,
	diffStatements,
	interpolateStatement,
	normalizeStatement,
	translateRemoteStatement,
	validatePolicyStatements,
} from '../src/Helpers/Policy/index.js';


const FUNCTION_ARN = 'arn:aws:lambda:us-west-1:443647657211:function:Gabriel__AWSVPNEndpointAssociation';

//	The statement this repo actually deploys, verbatim.
const REAL_STATEMENT = {
	FunctionName: '${FunctionName}',
	StatementId:  'AllowEventBridgeRuleInvoke',
	Action:       'lambda:InvokeFunction',
	Principal:    'events.amazonaws.com',
	SourceArn:    'arn:aws:events:${Region}:${AccountId}:rule/*',
};


test( 'buildInterpolationVariables parses every part of a function ARN', () => {
	const variables = buildInterpolationVariables( FUNCTION_ARN );
	assert.equal( variables.Region,       'us-west-1' );
	assert.equal( variables.AccountId,    '443647657211' );
	assert.equal( variables.FunctionName, 'Gabriel__AWSVPNEndpointAssociation' );

	assert.deepEqual( Object.keys( variables ).sort(), [ 'AccountId', 'FunctionName', 'Region' ] );
});


test( 'buildInterpolationVariables rejects a non-Lambda ARN', () => {
	assert.throws(
		() => buildInterpolationVariables( 'arn:aws:s3:::some-bucket' ),
		/Could not parse the deployed function's ARN/
	);
});


test( 'interpolateStatement substitutes the real statement correctly', () => {
	const variables = buildInterpolationVariables( FUNCTION_ARN );
	const result    = interpolateStatement( REAL_STATEMENT, variables );

	assert.equal( result.FunctionName, 'Gabriel__AWSVPNEndpointAssociation' );
	assert.equal( result.SourceArn,    'arn:aws:events:us-west-1:443647657211:rule/*' );
	assert.equal( result.Principal,    'events.amazonaws.com' );
});


test( 'interpolateStatement hard-errors on an unknown variable rather than passing it through', () => {
	const variables = buildInterpolationVariables( FUNCTION_ARN );
	assert.throws(
		() => interpolateStatement(
			{ StatementId: 'x', SourceArn: 'arn:aws:events:${AccountID}:rule/*' },	//	note the typo
			variables
		),
		/Unknown interpolation variable '\$\{AccountID\}'/
	);
});




test( 'validatePolicyStatements accepts the real statement', () => {
	assert.deepEqual( validatePolicyStatements( [ REAL_STATEMENT ], 'policy.json' ), [ REAL_STATEMENT ] );
});


test( 'validatePolicyStatements rejects a non-array', () => {
	assert.throws(
		() => validatePolicyStatements( { StatementId: 'x' }, 'policy.json' ),
		/must contain a JSON array/
	);
});


test( 'validatePolicyStatements rejects a literal FunctionName', () => {
	assert.throws(
		() => validatePolicyStatements(
			[ { ...REAL_STATEMENT, FunctionName: 'Gabriel__AWSVPNEndpointAssociation' } ],
			'policy.json'
		),
		/must be exactly "\$\{FunctionName\}"/
	);
});


test( 'validatePolicyStatements rejects unknown keys', () => {
	assert.throws(
		() => validatePolicyStatements( [ { ...REAL_STATEMENT, Qualifier: 'live' } ], 'policy.json' ),
		/unsupported key 'Qualifier'/
	);
});


test( 'validatePolicyStatements requires StatementId, Action and Principal', () => {
	for( const missing of [ 'StatementId', 'Action', 'Principal' ] ){
		const statement = { ...REAL_STATEMENT };
		delete statement[missing];
		assert.throws(
			() => validatePolicyStatements( [ statement ], 'policy.json' ),
			new RegExp( `requires a non-empty string at '${missing}'` ),
			`expected a failure when '${missing}' is absent`
		);
	}
});


test( 'validatePolicyStatements rejects duplicate StatementIds', () => {
	assert.throws(
		() => validatePolicyStatements( [ REAL_STATEMENT, REAL_STATEMENT ], 'policy.json' ),
		/more than one statement with StatementId/
	);
});


test( 'translateRemoteStatement converts a live AWS statement into authored shape', () => {
	//	The exact document shape AWS returns for an AddPermission-created statement.
	const remote = {
		Sid:       'AllowEventBridgeRuleInvoke',
		Effect:    'Allow',
		Principal: { Service: 'events.amazonaws.com' },
		Action:    'lambda:InvokeFunction',
		Resource:  FUNCTION_ARN,
		Condition: { ArnLike: { 'AWS:SourceArn': 'arn:aws:events:us-west-1:443647657211:rule/*' } },
	};

	assert.deepEqual( translateRemoteStatement( remote ), {
		StatementId: 'AllowEventBridgeRuleInvoke',
		Action:      'lambda:InvokeFunction',
		Principal:   'events.amazonaws.com',
		SourceArn:   'arn:aws:events:us-west-1:443647657211:rule/*',
	});
});


test( 'translateRemoteStatement reads SourceAccount and PrincipalOrgID', () => {
	const translated = translateRemoteStatement({
		Sid:       'OrgWide',
		Effect:    'Allow',
		Principal: { Service: 'events.amazonaws.com' },
		Action:    'lambda:InvokeFunction',
		Condition: {
			StringEquals: {
				'AWS:SourceAccount':  '443647657211',
				'aws:PrincipalOrgID': 'o-abc123',
			},
		},
	});

	assert.equal( translated.SourceAccount,  '443647657211' );
	assert.equal( translated.PrincipalOrgID, 'o-abc123' );
});


test( 'diffStatements reports identical when nothing differs', () => {
	const statements = [ { StatementId: 'a', Action: 'lambda:InvokeFunction', Principal: 'events.amazonaws.com' } ];
	const diff = diffStatements( statements, [ ...statements ] );

	assert.equal( diff.isIdentical, true );
	assert.equal( diff.unchanged.length, 1 );
	assert.equal( diff.added.length + diff.removed.length + diff.changed.length, 0 );
});


test( 'diffStatements classifies additions, removals and replacements', () => {
	const desired = [
		{ StatementId: 'keep',   Action: 'lambda:InvokeFunction', Principal: 'events.amazonaws.com' },
		{ StatementId: 'change', Action: 'lambda:InvokeFunction', Principal: 'events.amazonaws.com', SourceAccount: 'NEW' },
		{ StatementId: 'add',    Action: 'lambda:InvokeFunction', Principal: 'sns.amazonaws.com' },
	];
	const actual = [
		{ StatementId: 'keep',   Action: 'lambda:InvokeFunction', Principal: 'events.amazonaws.com' },
		{ StatementId: 'change', Action: 'lambda:InvokeFunction', Principal: 'events.amazonaws.com', SourceAccount: 'OLD' },
		{ StatementId: 'drop',   Action: 'lambda:InvokeFunction', Principal: 's3.amazonaws.com' },
	];

	const diff = diffStatements( desired, actual );

	assert.equal( diff.isIdentical, false );
	assert.deepEqual( diff.added.map( s => s.StatementId ),     [ 'add' ] );
	assert.deepEqual( diff.removed.map( s => s.StatementId ),   [ 'drop' ] );
	assert.deepEqual( diff.changed.map( e => e.StatementId ),   [ 'change' ] );
	assert.deepEqual( diff.unchanged.map( s => s.StatementId ), [ 'keep' ] );
});


test( 'FunctionName never participates in the diff', () => {
	//	It is not part of a remote statement, so its presence locally must not
	//	make an otherwise-matching policy look changed.
	const desired = [ { StatementId: 'a', Action: 'lambda:InvokeFunction', Principal: 'events.amazonaws.com', FunctionName: 'Whatever' } ];
	const actual  = [ { StatementId: 'a', Action: 'lambda:InvokeFunction', Principal: 'events.amazonaws.com' } ];

	assert.equal( diffStatements( desired, actual ).isIdentical, true );
	assert.equal( 'FunctionName' in normalizeStatement( desired[0] ), false );
});


test( 'interpolation is one-way: the helper exposes no inverse', async () => {
	//	Reverse-interpolation was removed deliberately. Guessing which literals
	//	in a live AWS policy "were" variables is a heuristic, and it was writing
	//	those guesses into the user's authored file. Comparison is literal-to-
	//	literal instead, and policy.json is never written by the tool.
	const policy = await import( '../src/Helpers/Policy/index.js' );

	assert.equal( policy.tokenizeStatement, undefined );
	assert.equal( policy.default.tokenizeStatement, undefined );
});


test( 'comparison works on interpolated literals, not on tokens', () => {
	const variables = buildInterpolationVariables( FUNCTION_ARN );

	//	What deploy-policy would send.
	const desired = ( () => {
		const interpolated = interpolateStatement( REAL_STATEMENT, variables );
		delete interpolated.FunctionName;
		return [ interpolated ];
	} )();

	//	What AWS actually holds, translated forward for comparison only.
	const actual = [ translateRemoteStatement({
		Sid:       'AllowEventBridgeRuleInvoke',
		Effect:    'Allow',
		Principal: { Service: 'events.amazonaws.com' },
		Action:    'lambda:InvokeFunction',
		Resource:  FUNCTION_ARN,
		Condition: { ArnLike: { 'AWS:SourceArn': 'arn:aws:events:us-west-1:443647657211:rule/*' } },
	}) ];

	//	Both sides are literal. No token ever appears in the comparison.
	assert.equal( desired[0].SourceArn, 'arn:aws:events:us-west-1:443647657211:rule/*' );
	assert.equal( diffStatements( desired, actual ).isIdentical, true );
});
