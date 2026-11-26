import { EmailOracle } from '@leyyo/email-oracle';
import { emailSuite, type EmailSuiteFailure } from '@leyyo/email/testing/suite';
import { useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf } from './oracle-api.ts';

/** OCI's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<EmailSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(401, 'NotAuthenticated'),
  quota: errorOf(429, 'TooManyRequests'),
  timeout: 'hang',
  rejected: errorOf(400, 'InvalidParameter'),
  provider: errorOf(500, 'InternalServerError'),
  unavailable: errorOf(503, 'ServiceUnavailable'),
};

const api = useFakeApi(() => sentOf(api.delivered));

// The behaviour of every driver, against a fake of OCI's e-mail submission API.
emailSuite(1, async () => {
  const email = EmailOracle.create('suite')
    .configure({
      ...KEYS,
      endpoint: api.url(),
      from: 'Velo <noreply@velo.example>',
      callTimeoutMs: 1000,
    })
    .attach();
  await email.connect();
  return {
    email,
    // No stored templates over its API.
    refuses: ['template'],
    failNext: (failure) => api.next.push(FAILURES[failure]),
    deliveries: () => api.delivered,
  };
});
