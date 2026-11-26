import { EmailAlibaba } from '@leyyo/email-alibaba';
import { emailSuite, type EmailSuiteFailure } from '@leyyo/email/testing/suite';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf } from './alibaba-api.ts';

/** DirectMail's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<EmailSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(404, 'InvalidMailAddress.NotFound'),
  quota: errorOf(400, 'Throttling.User'),
  timeout: 'hang',
  rejected: errorOf(400, 'InvalidReceiverName.Malformed'),
  provider: errorOf(500, 'InternalError'),
  unavailable: errorOf(503, 'ServiceUnavailable'),
};

const api = useFakeApi(() => sentOf(api.delivered));

// The behaviour of every driver, against a fake of DirectMail's RPC API.
emailSuite(1, async () => {
  attachFetch();
  const email = EmailAlibaba.create('suite')
    .configure({
      ...KEYS,
      baseUrl: api.url(),
      from: 'Velo <noreply@velo.example>',
      callTimeoutMs: 1000,
    })
    .attach();
  await email.connect();
  return {
    email,
    // SingleSendMail takes no cc, no files and only List-Unsubscribe and X-User-* headers.
    refuses: ['cc', 'attachments', 'headers'],
    failNext: (failure) => api.next.push(FAILURES[failure]),
    deliveries: () => api.delivered,
  };
});
