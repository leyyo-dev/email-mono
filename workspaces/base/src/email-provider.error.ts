import { BadGatewayError, ErrorDef } from '@leyyo/core';

/** Any other failure of the provider or of the driver's library (502). */
@ErrorDef({
  message: 'E-mail connection {{connection}} failed ({{op}})',
  fqn: 'leyyo.email.EmailProviderError',
})
export class EmailProviderError extends BadGatewayError {}
