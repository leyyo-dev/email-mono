import type { TestHttpReply } from '@leyyo/test';

/** How SparkPost answers a transmission: its id and the counts of the recipients. */
export function answerOf(count: number, accepted = 3): TestHttpReply {
  return {
    body: {
      results: {
        total_rejected_recipients: 0,
        total_accepted_recipients: accepted,
        id: `1123581321345589${String(count)}`,
      },
    },
  };
}

/** SparkPost's error answer: the status, the code and its message. */
export function errorOf(status: number, code: string, message: string): TestHttpReply {
  return { status, body: { errors: [{ message, code, description: message }] } };
}
