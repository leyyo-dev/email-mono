import type { TestHttpReply } from '@leyyo/test';

/** The project of the tests. */
export const PROJECT_ID = '11111111-2222-3333-4444-555555555555';

/** How Scaleway answers `POST .../emails`: one email per recipient, one Message-ID. */
export function sentOf(count: number, recipients = 1): TestHttpReply {
  return {
    body: {
      emails: Array.from({ length: recipients }, (_v, index) => ({
        id: `email-${String(count)}-${String(index)}`,
        message_id: `scw-message-${String(count)}`,
        status: 'new',
      })),
    },
  };
}

/** Scaleway's error answer, `{ type, message }`. */
export function errorOf(status: number, type: string): TestHttpReply {
  return { status, body: { type, message: `${type} (fake)` } };
}
