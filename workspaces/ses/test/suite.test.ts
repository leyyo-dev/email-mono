import { EmailSes } from '@leyyo/email-ses';
import { emailSuite, type EmailSuiteFailure } from '@leyyo/email/testing/suite';
import { useFakeApi, type FakeAnswer } from './fake-api.ts';
import { answerOf, errorOf, FAKE_CREDENTIALS } from './ses-api.ts';

/** SES's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<EmailSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(400, 'MailFromDomainNotVerifiedException'),
  quota: errorOf(429, 'TooManyRequestsException'),
  timeout: 'hang',
  rejected: errorOf(400, 'MessageRejected'),
  provider: errorOf(500, 'InternalFailure'),
  unavailable: errorOf(503, 'ServiceUnavailable'),
};

const api = useFakeApi(() => answerOf(api.delivered));

// The behaviour of every driver, against a fake of SES's API v2.
emailSuite(1, async () => {
  const email = EmailSes.create('suite')
    .configure({
      region: 'eu-west-1',
      ...FAKE_CREDENTIALS,
      endpoint: api.url(),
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
