import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';
import { createHmac } from 'node:crypto';

/** The AccessKey of the tests. */
export const KEYS = { accessKeyId: 'LTAIvelo', accessKeySecret: 'velo-secret' };

/** The parameters of a request of the fake: its form body. */
export function paramsOf(request: TestHttpRequest): Readonly<Record<string, string>> {
  return Object.fromEntries(new URLSearchParams(request.text));
}

/**
 * Whether the `Signature` of a request is right: computed again here, apart from the driver's
 * code, from the parameters and the secret.
 */
export function isSigned(request: TestHttpRequest, secret = KEYS.accessKeySecret): boolean {
  const { Signature: signature, ...params } = paramsOf(request);
  const encode = (v: string): string =>
    encodeURIComponent(v).replace(
      /[!'()*]/g,
      (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
    );
  const query = Object.keys(params)
    .sort()
    .map((k) => `${encode(k)}=${encode(params[k] ?? '')}`)
    .join('&');
  const expected = createHmac('sha1', `${secret}&`)
    .update(`POST&%2F&${encode(query)}`)
    .digest('base64');
  return signature === expected;
}

/** How DirectMail answers `SingleSendMail`: the ids of the sending and of the request. */
export function sentOf(count: number): TestHttpReply {
  return {
    body: {
      EnvId: `600000${String(count)}`,
      RequestId: `2D9F3A1B-0000-4000-8000-${String(count).padStart(12, '0')}`,
    },
  };
}

/** DirectMail's error answer: `{ Code, Message, RequestId }`. */
export function errorOf(status: number, code: string): TestHttpReply {
  return {
    status,
    body: {
      Code: code,
      Message: `${code} (fake)`,
      RequestId: 'A1B2C3D4-0000-4000-8000-000000000001',
    },
  };
}
