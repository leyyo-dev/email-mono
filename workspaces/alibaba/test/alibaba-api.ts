import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';
import { createHash, createHmac } from 'node:crypto';

/** The AccessKey of the tests. */
export const KEYS = { accessKeyId: 'LTAIvelo', accessKeySecret: 'velo-secret' };

/** The parameters of a request of the fake: its form body. */
export function paramsOf(request: TestHttpRequest): Readonly<Record<string, string>> {
  return Object.fromEntries(new URLSearchParams(request.text));
}

/**
 * Whether a request carries the signature V3 (ACS3-HMAC-SHA256) of the tests' key: computed again
 * here, apart from the driver's and the signer's code, as Alibaba Cloud documents it (`host`,
 * `content-type` and the `x-acs-*` headers signed, the body by its SHA-256).
 */
export function isSigned(request: TestHttpRequest, secret = KEYS.accessKeySecret): boolean {
  const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');
  if (request.headers['x-acs-content-sha256'] !== sha256(request.text)) {
    return false;
  }
  const names = Object.keys(request.headers)
    .filter((n) => n === 'host' || n === 'content-type' || n.startsWith('x-acs-'))
    .sort();
  const canonicalHeaders = names.map((n) => `${n}:${String(request.headers[n]).trim()}\n`).join('');
  const [path = '/', query = ''] = request.url.split('?');
  const canonical = [
    request.method,
    path,
    query,
    canonicalHeaders,
    names.join(';'),
    sha256(request.text),
  ].join('\n');
  const signature = createHmac('sha256', secret)
    .update(`ACS3-HMAC-SHA256\n${sha256(canonical)}`)
    .digest('hex');
  return (
    request.headers.authorization ===
    `ACS3-HMAC-SHA256 Credential=${KEYS.accessKeyId},SignedHeaders=${names.join(';')},Signature=${signature}`
  );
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
