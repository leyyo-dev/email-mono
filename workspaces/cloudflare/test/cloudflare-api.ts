import type { TestHttpReply } from '@leyyo/test';

/** The account of the tests. */
export const ACCOUNT_ID = '0123456789abcdef0123456789abcdef';

/** How Cloudflare answers `email/sending/send`, with the recipients it could not take. */
export function sentOf(count: number, bounced: readonly string[] = []): TestHttpReply {
  return {
    body: {
      success: true,
      errors: [],
      messages: [],
      result: {
        message_id: `<cf-${String(count)}@velo.example>`,
        delivered: [],
        permanent_bounces: bounced,
        queued: [],
        suppressed_recipients: [],
      },
    },
  };
}

/** Cloudflare's error answer: the envelope with `errors[].code`. */
export function errorOf(status: number, code: number): TestHttpReply {
  return {
    status,
    body: {
      success: false,
      errors: [{ code, message: `email.sending.error.${String(code)}` }],
      messages: [],
      result: null,
    },
  };
}
