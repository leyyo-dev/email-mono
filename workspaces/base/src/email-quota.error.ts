import { ErrorDef, TooManyRequestsError } from '@leyyo/core';

/**
 * The provider refused the message for a limit: a rate, a daily quota, a plan's volume, a busy
 * server (429, like every quota of a dependency in leyyo). The connection stays up.
 */
@ErrorDef({
  message: 'E-mail connection {{connection}} reached a limit of the provider ({{op}})',
  fqn: 'leyyo.email.EmailQuotaError',
})
export class EmailQuotaError extends TooManyRequestsError {}
