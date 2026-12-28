import { ErrorDef, ServiceUnavailableError } from '@leyyo/core';
import { FQN } from './leyyo/namespace.ts';
import { EMAIL_INTERNAL_PARAMS } from './internal-params.ts';

/**
 * The provider or the mail server cannot be reached: a refused or dropped connection, a DNS
 * failure, a connection that is closed. The only class that marks an optional connection down
 * (503).
 */
@ErrorDef(FQN, {
  message: 'E-mail connection {{connection}} is unavailable ({{op}})',
  internalParams: EMAIL_INTERNAL_PARAMS,
})
export class EmailUnavailableError extends ServiceUnavailableError {}
