import { BaseError, ErrorDef } from '@leyyo/core';
import { FQN } from './namespace.ts';

/**
 * The provider or the mail server refused the credentials (a wrong API key, a wrong SMTP
 * password) or the sender (a domain that is not verified): a problem of the setup (500), not of
 * the connection, so it never marks the connection down.
 */
@ErrorDef(FQN, {
  message: 'E-mail connection {{connection}} was refused its credentials or its sender ({{op}})',
})
export class EmailAuthenticationError extends BaseError {}
