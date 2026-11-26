import { EmailSparkpost } from '@leyyo/email-sparkpost';
import { emailSuite, type EmailSuiteFailure } from '@leyyo/email/testing/suite';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { answerOf, errorOf } from './sparkpost-api.ts';

/** SparkPost's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<EmailSuiteFailure, FakeAnswer>> = {
  authentication: { status: 401, body: { errors: [{ message: 'Unauthorized.' }] } },
  quota: errorOf(420, '2101', 'Exceed Sending Limit (sandbox)'),
  timeout: 'hang',
  rejected: errorOf(422, '1400', 'Invalid data format/type'),
  provider: errorOf(500, '1000', 'Internal error'),
  unavailable: { status: 503, body: { errors: [{ message: 'Service unavailable' }] } },
};

const api = useFakeApi(() => answerOf(api.delivered));

// The behaviour of every driver, against a fake of SparkPost's API.
emailSuite(1, async () => {
  attachFetch();
  const email = EmailSparkpost.create('suite')
    .configure({
      apiKey: 'sp-test',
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
