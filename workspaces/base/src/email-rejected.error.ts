import { ErrorDef, UnprocessableContentError } from '@leyyo/core';

/**
 * The provider refused this message: a recipient it does not deliver to (suppressed, bounced
 * before), content it does not take (too large, a blocked attachment), a field it does not know
 * (422). Sending it again as it is fails again.
 */
@ErrorDef({
  message: 'E-mail connection {{connection}} was refused the message by the provider ({{op}})',
  fqn: 'leyyo.email.EmailRejectedError',
})
export class EmailRejectedError extends UnprocessableContentError {}
