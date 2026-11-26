import { BadGatewayError, ErrorDef } from '@leyyo/core';
import { FQN } from './namespace.ts';

/** Any other failure of the provider or of the driver's library (502). */
@ErrorDef(FQN, {
  message: 'E-mail connection {{connection}} failed ({{op}})',
})
export class EmailProviderError extends BadGatewayError {}
