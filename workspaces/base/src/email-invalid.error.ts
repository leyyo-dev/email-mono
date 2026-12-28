import { BadRequestError, ErrorDef } from '@leyyo/core';
import { FQN } from './leyyo/namespace.ts';
import { EMAIL_INTERNAL_PARAMS } from './internal-params.ts';

/**
 * The message itself is wrong, found before anything is sent (400): no recipient, no body, an
 * empty subject, an address that is not one, a line break in a header, a body next to a template.
 * `field` names the part: `from`, `to`, `cc`, `bcc`, `reply-to`, `subject`, `body`,
 * `attachments`, `headers`, `tags`, `template`, `message-id` (malformed, or a driver that cannot
 * set it).
 */
@ErrorDef(FQN, {
  message: 'E-mail connection {{connection}} was given an invalid message ({{field}})',
  internalParams: EMAIL_INTERNAL_PARAMS,
})
export class EmailInvalidError extends BadRequestError {}
