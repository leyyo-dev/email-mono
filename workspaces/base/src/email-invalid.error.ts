import { BadRequestError, ErrorDef } from '@leyyo/core';
import { FQN } from './namespace.ts';

/**
 * The message itself is wrong, found before anything is sent (400): no recipient, no body, an
 * empty subject, an address that is not one, a line break in a header, a body next to a template.
 * `field` names the part: `from`, `to`, `cc`, `bcc`, `reply-to`, `subject`, `body`,
 * `attachments`, `headers`, `tags`, `template`, `message-id` (malformed, or a driver that cannot
 * set it).
 */
@ErrorDef(FQN, {
  message: 'E-mail message for {{connection}} is invalid ({{field}})',
})
export class EmailInvalidError extends BadRequestError {}
