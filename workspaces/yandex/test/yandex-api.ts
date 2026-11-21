import type { TestHttpReply } from '@leyyo/test';

/** The fixed static key the SDK signs the fake's requests with. */
export const FAKE_KEYS = { accessKeyId: 'YCAJEVELOEXAMPLE', secretAccessKey: 'velo-secret' };

/** How Postbox answers `SendEmail`: the id of the message. */
export function answerOf(count: number): TestHttpReply {
  return { body: { MessageId: `postbox-${String(count)}` } };
}

/** Postbox's error answer: `{ Code, message }` in the body, no `x-amzn-ErrorType` header. */
export function errorOf(status: number, code: string): TestHttpReply {
  return { status, body: { Code: code, message: `${code} from the fake` } };
}
