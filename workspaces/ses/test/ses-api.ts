import type { TestHttpReply } from '@leyyo/test';

/** The fixed credentials the SDK signs the fake's requests with. */
export const FAKE_CREDENTIALS = { accessKeyId: 'AKIDVELOEXAMPLE', secretAccessKey: 'velo-secret' };

/** How SES answers `SendEmail`: the id of the message. */
export function answerOf(count: number): TestHttpReply {
  return { body: { MessageId: `0100019a-ses-${String(count)}` } };
}

/** SES's error answer: the status and the error's name in `x-amzn-ErrorType`. */
export function errorOf(status: number, name: string): TestHttpReply {
  return {
    status,
    headers: { 'x-amzn-errortype': name },
    body: { message: `${name} from the fake` },
  };
}
