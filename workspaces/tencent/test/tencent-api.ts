import type { TestHttpReply } from '@leyyo/test';

/** The API key of the tests. */
export const KEYS = { secretId: 'AKIDvelo', secretKey: 'velo-secret' };

/** How Tencent answers `SendEmail`: the id of the message. */
export function sentOf(count: number): TestHttpReply {
  return {
    body: {
      Response: { MessageId: `qcloudses-${String(count)}`, RequestId: `req-${String(count)}` },
    },
  };
}

/** Tencent's error answer: 200 with `Response.Error`. */
export function errorOf(code: string): TestHttpReply {
  return {
    body: {
      Response: { Error: { Code: code, Message: `${code} (fake)` }, RequestId: 'req-error' },
    },
  };
}
