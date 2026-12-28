import { ErrorDef, UnprocessableContentError } from '@leyyo/core';
import { FQN } from './leyyo/namespace.ts';
import { EMAIL_INTERNAL_PARAMS } from './internal-params.ts';

/**
 * The provider refused this message: a recipient it does not deliver to (suppressed, bounced
 * before), content it does not take (too large, a blocked attachment), a field it does not know
 * (422). Sending it again as it is fails again.
 */
@ErrorDef(FQN, {
  message: 'E-mail connection {{connection}} was refused the message by the provider ({{op}})',
  internalParams: EMAIL_INTERNAL_PARAMS,
})
export class EmailRejectedError extends UnprocessableContentError {}
