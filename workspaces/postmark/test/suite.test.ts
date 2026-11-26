import { EmailPostmark } from '@leyyo/email-postmark';
import { emailSuite, type EmailSuiteFailure } from '@leyyo/email/testing/suite';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { answerOf } from './postmark-api.ts';

/** Postmark's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<EmailSuiteFailure, FakeAnswer>> = {
  authentication: { status: 401, body: { ErrorCode: 10, Message: 'Bad or missing server token' } },
  quota: { status: 429, body: { Message: 'Rate limit exceeded' } },
  timeout: 'hang',
  rejected: { status: 422, body: { ErrorCode: 300, Message: 'Invalid email request' } },
  provider: { status: 500, body: { ErrorCode: 101, Message: 'Internal error' } },
  unavailable: { status: 503, body: { ErrorCode: 100, Message: 'Maintenance' } },
};

const api = useFakeApi((request) => answerOf(request, api.delivered));

// The behaviour of every driver, against a fake of Postmark's API.
emailSuite(1, async () => {
  attachFetch();
  const email = EmailPostmark.create('suite')
    .configure({
      serverToken: 'POSTMARK_API_TEST',
      baseUrl: api.url(),
      from: 'Velo <noreply@velo.example>',
      callTimeoutMs: 1000,
    })
    .attach();
  await email.connect();
  return {
    email,
    failNext: (failure) => api.next.push(FAILURES[failure]),
    deliveries: () => api.delivered,
  };
});
