import { EmailSendgrid } from '@leyyo/email-sendgrid';
import { emailSuite, type EmailSuiteFailure } from '@leyyo/email/testing/suite';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { answerOf } from './sendgrid-api.ts';

/** SendGrid's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<EmailSuiteFailure, FakeAnswer>> = {
  authentication: { status: 401, body: { errors: [{ message: 'Permission denied' }] } },
  quota: { status: 429, body: { errors: [{ message: 'Too many requests' }] } },
  timeout: 'hang',
  rejected: { status: 400, body: { errors: [{ message: 'Invalid email', field: 'to' }] } },
  provider: { status: 500, body: { errors: [{ message: 'Internal error' }] } },
  unavailable: { status: 503, body: 'Service unavailable' },
};

const api = useFakeApi((request) => answerOf(request, api.delivered));

// The behaviour of every driver, against a fake of SendGrid's API.
emailSuite(1, async () => {
  attachFetch();
  const email = EmailSendgrid.create('suite')
    .configure({
      apiKey: 'SG.test',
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
