import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** How Postmark answers: its server for `GET /server`, the id of the message for a send. */
export function answerOf(request: TestHttpRequest, count: number): TestHttpReply {
  if (request.method === 'GET' && request.path === '/server') {
    return { body: { ID: 1, Name: 'Velo' } };
  }
  return {
    body: {
      To: 'zofia.wojcik@mail.example',
      SubmittedAt: '2026-11-21T10:00:00Z',
      MessageID: `pm-${String(count)}`,
      ErrorCode: 0,
      Message: 'OK',
    },
  };
}
