/**
 *	Marker class for errors that represent a legitimate, user-facing operational
 *	condition (missing config file, forbidden config shape, missing env file,
 *	bad CLI args, etc.) rather than an unexpected bug.
 *
 *	The CLI catches these at the top level and prints only `error.message`
 *	(no stack) so the terminal stays readable. Truly unexpected errors still
 *	get a full stack dump.
 *
 *	Pass `--verbose` on any command to force a full stack dump regardless.
 */
export class ExpectedError extends Error {
	constructor( message ){
		super( message );
		this.name = 'ExpectedError';
	}
}

export default { ExpectedError };
