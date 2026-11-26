import { EmailYandex } from '@leyyo/email-yandex';
import { emailSuite, type EmailSuiteFailure } from '@leyyo/email/testing/suite';
import { useFakeApi, type FakeAnswer } from './fake-api.ts';
import { answerOf, errorOf, FAKE_KEYS } from './yandex-api.ts';

/** Postbox's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<EmailSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(400, 'MailFromDomainNotVerifiedException'),
  quota: errorOf(429, 'TooManyRequestsException'),
  timeout: 'hang',
  rejected: errorOf(400, 'MessageRejected'),
  provider: errorOf(500, 'InternalFailure'),
  unavailable: errorOf(503, 'ServiceUnavailable'),
};

const api = useFakeApi(() => answerOf(api.delivered));

// The behaviour of every driver, against a fake of Postbox's SES-compatible API.
emailSuite(1, async () => {
  const email = EmailYandex.create('suite')
    .configure({
      ...FAKE_KEYS,
      endpoint: api.url(),
      from: 'Velo <noreply@velo.example>',
      callTimeoutMs: 1000,
    })
    .attach();
  await email.connect();
  return {
    email,
    // Postbox takes only templates given in the request, none stored.
    refuses: ['reply-to', 'template'],
    failNext: (failure) => api.next.push(FAILURES[failure]),
    deliveries: () => api.delivered,
  };
});
