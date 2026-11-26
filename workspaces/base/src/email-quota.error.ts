import { ErrorDef, TooManyRequestsError } from '@leyyo/core';
import { FQN } from './namespace.ts';

/**
 * The provider refused the message for a limit: a rate, a daily quota, a plan's volume, a busy
 * server (429, like every quota of a dependency in leyyo). The connection stays up.
 */
@ErrorDef(FQN, {
  message: 'E-mail connection {{connection}} reached a limit of the provider ({{op}})',
})
export class EmailQuotaError extends TooManyRequestsError {}
