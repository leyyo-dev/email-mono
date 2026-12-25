import { BaseError } from '@leyyo/core';

/** Reads what became of a failed message off the error of `EmailBase.send`. */
export interface SendOutcome {
  /** Whether the message may have gone (`params.recipients` counts `unknown` ones). */
  isUncertain(e: unknown): boolean;
}

class SendOutcomeImpl implements SendOutcome {
  isUncertain(e: unknown): boolean {
    const counts = e instanceof BaseError ? e.params['recipients'] : undefined;
    return (
      typeof counts === 'object' &&
      counts !== null &&
      'unknown' in counts &&
      Number(counts.unknown) > 0
    );
  }
}

/** Reads what became of a failed message: `sendOutcome.isUncertain(error)`. */
export const sendOutcome: SendOutcome = new SendOutcomeImpl();
