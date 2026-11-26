import { EmailMailgun } from '@leyyo/email-mailgun';
import { emailSuite, type EmailSuiteFailure } from '@leyyo/email/testing/suite';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';

/** Mailgun's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<EmailSuiteFailure, FakeAnswer>> = {
  authentication: { status: 401, body: 'Forbidden' },
  quota: { status: 429, body: { message: 'Too many requests' } },
  timeout: 'hang',
  rejected: { status: 400, body: { message: "'to' parameter is not a valid address" } },
  provider: { status: 500, body: { message: 'Internal server error' } },
  unavailable: { status: 503, body: { message: 'Service unavailable' } },
};

const api = useFakeApi(() => ({
  body: { id: `<mg-${String(api.delivered)}@mg.velo.example>`, message: 'Queued. Thank you.' },
}));

// The behaviour of every driver, against a fake of Mailgun's API.
emailSuite(1, async () => {
  attachFetch();
  const email = EmailMailgun.create('suite')
    .configure({
      apiKey: 'key-test',
      domain: 'mg.velo.example',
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
