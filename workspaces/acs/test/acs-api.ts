import { createHash, createHmac } from 'node:crypto';
import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The access key of the tests' resource, base64 as the portal shows it. */
const ACCESS_KEY = Buffer.from('velo-access-key-of-the-tests').toString('base64');

/** The tenant of the tests. */
export const TENANT_ID = '11111111-2222-3333-4444-555555555555';

/** The connection string of a resource at `url`. */
export function connectionStringOf(url: string): string {
  return `endpoint=${url}/;accesskey=${ACCESS_KEY}`;
}

/**
 * Whether a request carries the HMAC-SHA256 signature of the access key: computed again here, apart
 * from the driver's code, as ACS documents it.
 */
export function isSigned(request: TestHttpRequest): boolean {
  const date = String(request.headers['x-ms-date']);
  const hash = createHash('sha256').update(request.text).digest('base64');
  if (request.headers['x-ms-content-sha256'] !== hash) {
    return false;
  }
  const toSign = `${request.method}\n${request.url}\n${date};${String(request.headers.host)};${hash}`;
  const signature = createHmac('sha256', Buffer.from(ACCESS_KEY, 'base64'))
    .update(toSign)
    .digest('base64');
  return (
    request.headers.authorization ===
    `HMAC-SHA256 SignedHeaders=x-ms-date;host;x-ms-content-sha256&Signature=${signature}`
  );
}

/** How Entra ID answers the client-credentials grant: the token `acs-token-<count>`. */
export function tokenOf(count: number): TestHttpReply {
  return {
    body: { token_type: 'Bearer', expires_in: 3599, access_token: `acs-token-${String(count)}` },
  };
}

/** How ACS answers `emails:send`: 202 with the operation's id. */
export function acceptedOf(
  count: number,
  url = 'https://velo.communication.azure.example',
): TestHttpReply {
  const id = `8540c0de-899f-5cce-acb5-${String(count).padStart(12, '0')}`;
  return {
    status: 202,
    headers: {
      'operation-location': `${url}/emails/operations/${id}?api-version=2025-09-01`,
      'retry-after': '30',
    },
    body: { id, status: 'Running' },
  };
}

/** An error answer of ACS, `{ error: { code, message } }`. */
export function acsErrorOf(status: number, code: string): TestHttpReply {
  return {
    status,
    headers: { 'x-ms-error-code': code },
    body: { error: { code, message: `${code} (fake)` } },
  };
}
