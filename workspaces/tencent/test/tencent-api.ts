import { createHash, createHmac } from 'node:crypto';
import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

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

/**
 * Whether a request carries the TC3-HMAC-SHA256 signature of the tests' key: computed again here,
 * apart from the driver's and the signer's code, as Tencent documents it.
 */
export function isSigned(request: TestHttpRequest): boolean {
  const hmac = (key: string | Buffer, text: string): Buffer =>
    createHmac('sha256', key).update(text).digest();
  const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');
  const timestamp = String(request.headers['x-tc-timestamp']);
  const date = new Date(Number(timestamp) * 1000).toISOString().slice(0, 10);
  const [path = '', query = ''] = request.url.split('?');
  const canonical = [
    request.method,
    path,
    query,
    `content-type:${String(request.headers['content-type'])}\nhost:${String(request.headers.host)}\n`,
    'content-type;host',
    sha256(request.text),
  ].join('\n');
  const scope = `${date}/ses/tc3_request`;
  const toSign = ['TC3-HMAC-SHA256', timestamp, scope, sha256(canonical)].join('\n');
  const key = hmac(hmac(hmac(`TC3${KEYS.secretKey}`, date), 'ses'), 'tc3_request');
  const signature = hmac(key, toSign).toString('hex');
  return (
    request.headers.authorization ===
    `TC3-HMAC-SHA256 Credential=${KEYS.secretId}/${scope}, SignedHeaders=content-type;host, Signature=${signature}`
  );
}
