import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The tenant of the tests. */
export const TENANT_ID = '11111111-2222-3333-4444-555555555555';

/** How Entra ID answers the client-credentials grant: the token `graph-token-<count>`. */
export function tokenOf(count: number): TestHttpReply {
  return {
    body: {
      token_type: 'Bearer',
      expires_in: 3599,
      ext_expires_in: 3599,
      access_token: `graph-token-${String(count)}`,
    },
  };
}

/** How Graph answers `sendMail`: 202 with no body, the id of its request in `request-id`. */
export function sentOf(_request: TestHttpRequest, count: number): TestHttpReply {
  return {
    status: 202,
    headers: {
      'request-id': `graph-request-${String(count)}`,
      'client-request-id': `graph-request-${String(count)}`,
    },
  };
}

/** An error answer of Graph, `{ error: { code, message } }`. */
export function graphErrorOf(status: number, code: string): TestHttpReply {
  return { status, body: { error: { code, message: `${code} (fake)` } } };
}
