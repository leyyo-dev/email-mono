import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/**
 * How SendGrid answers: the scopes of the key for `GET /v3/scopes`, 202 with no body and the id in
 * `X-Message-Id` for a send.
 */
export function answerOf(request: TestHttpRequest, count: number): TestHttpReply {
  if (request.method === 'GET' && request.path === '/v3/scopes') {
    return { body: { scopes: ['mail.send', 'scopes.read'] } };
  }
  return { status: 202, headers: { 'X-Message-Id': `sg-${String(count)}` } };
}
