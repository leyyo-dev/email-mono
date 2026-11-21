import { ErrorDef, ServiceUnavailableError } from '@leyyo/core';

/**
 * The provider or the mail server cannot be reached: a refused or dropped connection, a DNS
 * failure, a connection that is closed. The only class that marks an optional connection down
 * (503).
 */
@ErrorDef({
  message: 'E-mail connection {{connection}} is unavailable ({{op}})',
  fqn: 'leyyo.email.EmailUnavailableError',
})
export class EmailUnavailableError extends ServiceUnavailableError {}
