import type { TestHttpReply } from '@leyyo/test';

/** How Mailjet answers a send: one result, the id of the message under every `To`. */
export function answerOf(count: number): TestHttpReply {
  return {
    body: {
      Messages: [
        {
          Status: 'success',
          CustomID: '',
          To: [
            {
              Email: 'zofia.wojcik@mail.example',
              MessageUUID: `1ab23cd4-e567-8901-2345-${String(count).padStart(12, '0')}`,
              MessageID: 288230376151711744,
              MessageHref: 'https://api.mailjet.com/v3/REST/message/288230376000000000',
            },
          ],
        },
      ],
    },
  };
}

/** Mailjet's error answer for one message: its status and its code. */
export function errorOf(status: number, code: string): TestHttpReply {
  return {
    status,
    body: {
      Messages: [
        {
          Status: 'error',
          Errors: [
            {
              ErrorIdentifier: 'f987654c-ba32-1098-7654-3210fedcba98',
              ErrorCode: code,
              StatusCode: status,
              ErrorMessage: 'The message was refused',
              ErrorRelatedTo: ['To'],
            },
          ],
        },
      ],
    },
  };
}
