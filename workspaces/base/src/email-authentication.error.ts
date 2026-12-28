import { BaseError, ErrorDef } from '@leyyo/core';
import { FQN } from './leyyo/namespace.ts';
import { EMAIL_INTERNAL_PARAMS } from './internal-params.ts';

/**
 * The provider or the mail server refused the credentials (a wrong API key, a wrong SMTP
 * password) or the sender (a domain that is not verified): a problem of the setup (500), not of
 * the connection, so it never marks the connection down.
 */
@ErrorDef(FQN, {
  message: 'E-mail connection {{connection}} was refused its credentials or its sender ({{op}})',
  internalParams: EMAIL_INTERNAL_PARAMS,
})
export class EmailAuthenticationError extends BaseError {}
