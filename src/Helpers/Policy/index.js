import { ExpectedError } from '../Errors/index.js';


/*	The resource-based policy statement fields node-aws-lambda authors.
*
*	This is AWS's `AddPermissionRequest` shape minus the parts that are not
*	authored by a human:
*		-	`FunctionName`	-	comes from `.lambda/config.json` (interpolated).
*		-	`RevisionId`	-	an optimistic-concurrency token, not content.
*		-	`Qualifier`		-	selects WHICH policy is written (a version/alias
*								has its own), so it is a call-level concern
*								rather than statement content.
*/
export const AUTHORABLE_STATEMENT_KEYS = Object.freeze([
	'FunctionName',
	'StatementId',
	'Action',
	'Principal',
	'SourceArn',
	'SourceAccount',
	'PrincipalOrgID',
	'EventSourceToken',
	'FunctionUrlAuthType',
]);

export const REQUIRED_STATEMENT_KEYS = Object.freeze([
	'StatementId',
	'Action',
	'Principal',
]);

/*	Fields that carry a value AWS stores. `FunctionName` is excluded: it is not
*	part of a remote statement (it is the resource the policy hangs off), so it
*	must not participate in the local-vs-remote comparison.
*/
const COMPARABLE_STATEMENT_KEYS = Object.freeze(
	AUTHORABLE_STATEMENT_KEYS.filter( key => key !== 'FunctionName' )
);


/**
 *	The interpolation variables `.lambda/policy.json` supports.
 *
 *	These are node-aws-lambda's own tokens - AWS has no concept of them. They
 *	are substituted locally, before anything is sent to AWS, from the live
 *	function's ARN so the values can never drift from reality.
 *
 *	@param	{string}	functionArn		e.g. arn:aws:lambda:us-west-1:123456789012:function:MyFn
 *	@return {Object<string,string>}
 */
export function buildInterpolationVariables( functionArn ){
	const parts = String( functionArn ).split( ':' );

	//	arn : partition : service : region : accountId : 'function' : name
	if( parts.length < 7 || parts[0] !== 'arn' || parts[2] !== 'lambda' ){
		throw new ExpectedError(
			`Could not parse the deployed function's ARN: '${functionArn}'.\n`
			+ `Expected the form 'arn:<partition>:lambda:<region>:<account-id>:function:<name>'.`
		);
	}

	return {
		Region:       parts[3],
		AccountId:    parts[4],
		FunctionName: parts.slice( 6 ).join( ':' ),
	};
}


/**
 *	Substitute `${Name}` tokens throughout a statement's string values.
 *	An unknown token is a hard error rather than a silent passthrough - a
 *	typo'd `${AccountID}` must not reach AWS as a literal.
 */
export function interpolateStatement( statement, variables ){
	const output = {};

	for( const [key, value] of Object.entries( statement ) ){
		if( typeof value !== 'string' ){
			output[key] = value;
			continue;
		}

		output[key] = value.replace( /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, ( _match, name ) => {
			if( !( name in variables ) ){
				throw new ExpectedError(
					`Unknown interpolation variable '\${${name}}' in policy statement `
					+ `'${statement.StatementId ?? '(no StatementId)'}' at key '${key}'.\n`
					+ `Supported variables: ${Object.keys( variables ).map( n => '${'+n+'}' ).join( ', ' )}`
				);
			}
			return variables[name];
		});
	}

	return output;
}


/**
 *	Validate the authored `.lambda/policy.json` payload.
 *
 *	@param	{*}			parsed		Whatever `JSON.parse` produced.
 *	@param	{string}	filePath	For error messages.
 *	@return {Array<Object>}
 */
export function validatePolicyStatements( parsed, filePath ){

	if( !Array.isArray( parsed ) ){
		throw new ExpectedError(
			`${filePath} must contain a JSON array of permission statements.\n`
			+ `Received: ${parsed === null ? 'null' : typeof parsed}.`
		);
	}

	const seenStatementIds = new Set();

	parsed.forEach( ( statement, index ) => {
		const where = `${filePath} [statement ${index}]`;

		if( !statement || typeof statement !== 'object' || Array.isArray( statement ) ){
			throw new ExpectedError( `${where} must be a JSON object.` );
		}

		for( const key of Object.keys( statement ) ){
			if( !AUTHORABLE_STATEMENT_KEYS.includes( key ) ){
				throw new ExpectedError(
					`${where} has unsupported key '${key}'.\n`
					+ `Supported keys: ${AUTHORABLE_STATEMENT_KEYS.join( ', ' )}.\n`
					+ `See AddPermissionRequest: https://docs.aws.amazon.com/AWSJavaScriptSDK/v3/latest/client/lambda/command/AddPermissionCommand/`
				);
			}
		}

		//	`FunctionName` stays visible in the file for readability, but
		//	`.lambda/config.json` remains its single source of truth. Anything
		//	other than the token would let the two definitions disagree.
		if( 'FunctionName' in statement && statement.FunctionName !== '${FunctionName}' ){
			throw new ExpectedError(
				`${where} sets FunctionName to '${statement.FunctionName}'.\n`
				+ `It must be exactly "\${FunctionName}" - the real name comes from .lambda/config.json,\n`
				+ `which is the single source of truth for it.`
			);
		}

		for( const key of REQUIRED_STATEMENT_KEYS ){
			const value = statement[key];
			if( typeof value !== 'string' || value.trim() === '' ){
				throw new ExpectedError( `${where} requires a non-empty string at '${key}'.` );
			}
		}

		if( seenStatementIds.has( statement.StatementId ) ){
			throw new ExpectedError(
				`${filePath} contains more than one statement with StatementId '${statement.StatementId}'.\n`
				+ `AWS keys resource-policy statements by StatementId; they must be unique.`
			);
		}
		seenStatementIds.add( statement.StatementId );
	});

	return parsed;
}


/**
 *	Case-insensitive lookup within an IAM `Condition` block. IAM condition keys
 *	are case-insensitive and AWS echoes them back capitalised as `AWS:SourceArn`.
 */
function readCondition( condition, operator, key ){
	const operatorBlock = condition?.[operator];
	if( !operatorBlock )	return undefined;

	const matchedKey = Object.keys( operatorBlock )
		.find( candidate => candidate.toLowerCase() === key.toLowerCase() );

	if( matchedKey === undefined )	return undefined;

	const value = operatorBlock[matchedKey];
	return Array.isArray( value ) ? value[0] : value;
}


/**
 *	Translate one statement of a live AWS policy document into the shape
 *	`.lambda/policy.json` authors.
 *
 *	This is lossless in practice: Lambda has no `PutPolicy` API, so every
 *	statement in a function's resource policy was necessarily created by
 *	`AddPermission` and is therefore expressible in `AddPermission` terms.
 */
export function translateRemoteStatement( remoteStatement ){
	const principal = typeof remoteStatement.Principal === 'string'
		? remoteStatement.Principal
		: ( remoteStatement.Principal?.Service ?? remoteStatement.Principal?.AWS ?? remoteStatement.Principal?.['*'] );

	const action = Array.isArray( remoteStatement.Action )
		? remoteStatement.Action[0]
		: remoteStatement.Action;

	const condition = remoteStatement.Condition;

	const translated = {
		StatementId:         remoteStatement.Sid,
		Action:              action,
		Principal:           Array.isArray( principal ) ? principal[0] : principal,
		SourceArn:           readCondition( condition, 'ArnLike', 'AWS:SourceArn' )
		                     ?? readCondition( condition, 'StringEquals', 'AWS:SourceArn' ),
		SourceAccount:       readCondition( condition, 'StringEquals', 'AWS:SourceAccount' ),
		PrincipalOrgID:      readCondition( condition, 'StringEquals', 'aws:PrincipalOrgID' ),
		EventSourceToken:    readCondition( condition, 'StringEquals', 'lambda:EventSourceToken' ),
		FunctionUrlAuthType: readCondition( condition, 'StringEquals', 'lambda:FunctionUrlAuthType' ),
	};

	//	Drop undefined keys so the result compares cleanly against authored files.
	return Object.fromEntries(
		Object.entries( translated ).filter( ([, value]) => value !== undefined )
	);
}


/**
 *	Reduce a statement to a canonical, comparable form: only value-carrying
 *	keys, in a fixed order, with undefined/empty dropped.
 */
export function normalizeStatement( statement ){
	const normalized = {};
	for( const key of COMPARABLE_STATEMENT_KEYS ){
		const value = statement[key];
		if( value !== undefined && value !== null && value !== '' ){
			normalized[key] = value;
		}
	}
	return normalized;
}


function fingerprint( statement ){
	return JSON.stringify( normalizeStatement( statement ) );
}


/**
 *	Compare desired (local, interpolated) against actual (remote, translated).
 *
 *	@return {{
 *		added:     Array<Object>,
 *		removed:   Array<Object>,
 *		changed:   Array<{ StatementId: string, from: Object, to: Object }>,
 *		unchanged: Array<Object>,
 *		isIdentical: boolean,
 *	}}
 */
export function diffStatements( desiredStatements, actualStatements ){
	const desiredById = new Map( desiredStatements.map( s => [ s.StatementId, s ] ) );
	const actualById  = new Map( actualStatements.map( s => [ s.StatementId, s ] ) );

	const added     = [];
	const removed   = [];
	const changed   = [];
	const unchanged = [];

	for( const [statementId, desired] of desiredById ){
		const actual = actualById.get( statementId );
		if( !actual ){
			added.push( desired );
		}
		else if( fingerprint( desired ) !== fingerprint( actual ) ){
			changed.push({ StatementId: statementId, from: actual, to: desired });
		}
		else {
			unchanged.push( desired );
		}
	}

	for( const [statementId, actual] of actualById ){
		if( !desiredById.has( statementId ) )	removed.push( actual );
	}

	return {
		added,
		removed,
		changed,
		unchanged,
		isIdentical: added.length === 0 && removed.length === 0 && changed.length === 0,
	};
}


/**
 *	Render a human-readable diff. Returns an array of lines so the caller
 *	controls colouring and stream.
 */
export function formatStatementDiff( diff ){
	const lines = [];

	const render = statement => JSON.stringify( normalizeStatement( statement ), null, 2 )
		.split( '\n' )
		.map( line => `      ${line}` )
		.join( '\n' );

	for( const statement of diff.added ){
		lines.push( `  + ADD     ${statement.StatementId}` );
		lines.push( render( statement ) );
	}

	for( const entry of diff.changed ){
		lines.push( `  ~ REPLACE ${entry.StatementId}` );
		lines.push( `    from:` );
		lines.push( render( entry.from ) );
		lines.push( `    to:` );
		lines.push( render( entry.to ) );
	}

	for( const statement of diff.removed ){
		lines.push( `  - REMOVE  ${statement.StatementId}` );
		lines.push( render( statement ) );
	}

	for( const statement of diff.unchanged ){
		lines.push( `    keep    ${statement.StatementId}` );
	}

	return lines;
}


export default {
	AUTHORABLE_STATEMENT_KEYS,
	REQUIRED_STATEMENT_KEYS,
	buildInterpolationVariables,
	interpolateStatement,
	validatePolicyStatements,
	translateRemoteStatement,
	normalizeStatement,
	diffStatements,
	formatStatementDiff,
};
