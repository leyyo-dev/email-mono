import { ErrorDef, GatewayTimeoutError } from '@leyyo/core';
import { FQN } from './leyyo/namespace.ts';
import { EMAIL_INTERNAL_PARAMS } from './internal-params.ts';

/**
 * The provider did not answer in time (`callTimeoutMs`), or refused the message for now; sending
 * again later may help (504). The message may still have been sent. The connection stays up.
 */
@ErrorDef(FQN, {
  message: 'E-mail connection {{connection}} did not answer in time ({{op}})',
  internalParams: EMAIL_INTERNAL_PARAMS,
})
export class EmailTimeoutError extends GatewayTimeoutError {}
