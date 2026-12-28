import { BadGatewayError, ErrorDef } from '@leyyo/core';
import { FQN } from './leyyo/namespace.ts';
import { EMAIL_INTERNAL_PARAMS } from './internal-params.ts';

/** Any other failure of the provider or of the driver's library (502). */
@ErrorDef(FQN, {
  message: 'E-mail connection {{connection}} failed ({{op}})',
  internalParams: EMAIL_INTERNAL_PARAMS,
})
export class EmailProviderError extends BadGatewayError {}
