import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** How Brevo answers: its account for `GET /v3/account`, the id of the message for a send. */
export function answerOf(request: TestHttpRequest, count: number): TestHttpReply {
  if (request.method === 'GET' && request.path === '/v3/account') {
    return { body: { email: 'ops@velo.example', companyName: 'Velo' } };
  }
  return { status: 201, body: { messageId: `<br-${String(count)}@smtp-relay.mailin.fr>` } };
}
