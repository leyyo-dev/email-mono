import { EmailMailtrap } from '@leyyo/email-mailtrap';
import { emailSuite, type EmailSuiteFailure } from '@leyyo/email/testing/suite';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';

/** Mailtrap's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<EmailSuiteFailure, FakeAnswer>> = {
  authentication: { status: 401, body: { success: false, errors: ['Unauthorized'] } },
  quota: { status: 429, body: { success: false, errors: ['Too many requests'] } },
  timeout: 'hang',
  rejected: { status: 400, body: { success: false, errors: ["'to' address is invalid"] } },
  provider: { status: 500, body: { success: false, errors: ['Internal error'] } },
  unavailable: { status: 503, body: { success: false, errors: ['Service unavailable'] } },
};

const api = useFakeApi(() => ({
  body: { success: true, message_ids: [`mt-${String(api.delivered)}`] },
}));

// The behaviour of every driver, against a fake of Mailtrap's sandbox API.
emailSuite(1, async () => {
  attachFetch();
  const email = EmailMailtrap.create('suite')
    .configure({
      apiToken: 'mt-test',
      inboxId: 2804,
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
