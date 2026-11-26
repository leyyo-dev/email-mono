import { EmailMailjet } from '@leyyo/email-mailjet';
import { emailSuite, type EmailSuiteFailure } from '@leyyo/email/testing/suite';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { answerOf, errorOf } from './mailjet-api.ts';

/** Mailjet's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<EmailSuiteFailure, FakeAnswer>> = {
  authentication: {
    status: 401,
    body: { ErrorIdentifier: 'x', StatusCode: 401, ErrorMessage: 'API key authentication failure' },
  },
  quota: { status: 429, body: { ErrorMessage: 'Too many requests', StatusCode: 429 } },
  timeout: 'hang',
  rejected: errorOf(400, 'send-0003'),
  provider: { status: 500, body: { ErrorMessage: 'Internal error', StatusCode: 500 } },
  unavailable: { status: 503, body: { ErrorMessage: 'Service unavailable', StatusCode: 503 } },
};

const api = useFakeApi(() => answerOf(api.delivered));

// The behaviour of every driver, against a fake of Mailjet's API.
emailSuite(1, async () => {
  attachFetch();
  const email = EmailMailjet.create('suite')
    .configure({
      apiKey: 'mj-key',
      secretKey: 'mj-secret',
      baseUrl: api.url(),
      from: 'Velo <noreply@velo.example>',
      callTimeoutMs: 1000,
    })
    .attach();
  await email.connect();
  return {
    email,
    // Mailjet numbers its templates.
    templateId: '4815162',
    failNext: (failure) => api.next.push(FAILURES[failure]),
    deliveries: () => api.delivered,
  };
});
