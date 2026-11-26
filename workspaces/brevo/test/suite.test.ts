import { EmailBrevo } from '@leyyo/email-brevo';
import { emailSuite, type EmailSuiteFailure } from '@leyyo/email/testing/suite';
import { answerOf } from './brevo-api.ts';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';

/** Brevo's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<EmailSuiteFailure, FakeAnswer>> = {
  authentication: { status: 401, body: { code: 'unauthorized', message: 'Key not found' } },
  quota: { status: 402, body: { code: 'not_enough_credits', message: 'Not enough credits' } },
  timeout: 'hang',
  rejected: { status: 400, body: { code: 'invalid_parameter', message: 'email is not valid' } },
  provider: { status: 500, body: { message: 'Internal error' } },
  unavailable: { status: 503, body: { message: 'Service unavailable' } },
};

const api = useFakeApi((request) => answerOf(request, api.delivered));

// The behaviour of every driver, against a fake of Brevo's API.
emailSuite(1, async () => {
  attachFetch();
  const email = EmailBrevo.create('suite')
    .configure({
      apiKey: 'xkeysib-test',
      baseUrl: api.url(),
      from: 'Velo <noreply@velo.example>',
      callTimeoutMs: 1000,
    })
    .attach();
  await email.connect();
  return {
    email,
    // Brevo numbers its templates.
    templateId: '17',
    failNext: (failure) => api.next.push(FAILURES[failure]),
    deliveries: () => api.delivered,
  };
});
