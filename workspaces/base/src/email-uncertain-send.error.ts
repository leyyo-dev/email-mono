import { ErrorDef, UnprocessableContentError } from '@leyyo/core';
import { FQN } from './leyyo/namespace.ts';
import { EMAIL_INTERNAL_PARAMS } from './internal-params.ts';

/**
 * A scheduled or queued mail may have gone and is not sent again (422, so the delayed job is parked
 * and the queue's job fails at once, never tried again): its call timed out, broke once made or got
 * a 5xx. The records of the provider say whether it went. Rescheduling the parked job, or retrying
 * the failed one, sends it again.
 */
@ErrorDef(FQN, {
  message: 'A mail may have gone on e-mail connection {{connection}}; it is not sent again',
  internalParams: EMAIL_INTERNAL_PARAMS,
})
export class EmailUncertainSendError extends UnprocessableContentError {}
