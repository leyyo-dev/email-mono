import { EmailAcs } from '@leyyo/email-acs';
import { emailSuite, type EmailSuiteFailure } from '@leyyo/email/testing/suite';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { acceptedOf, acsErrorOf, connectionStringOf } from './acs-api.ts';

/** ACS's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<EmailSuiteFailure, FakeAnswer>> = {
  authentication: acsErrorOf(401, 'Denied'),
  quota: acsErrorOf(429, 'TooManyRequests'),
  timeout: 'hang',
  rejected: acsErrorOf(400, 'BadRequest'),
  provider: acsErrorOf(500, 'InternalServerError'),
  unavailable: acsErrorOf(503, 'ServiceUnavailable'),
};

const api = useFakeApi(() => acceptedOf(api.delivered));

// The behaviour of every driver, against a fake of the Email API of ACS (access key).
emailSuite(1, async () => {
  attachFetch();
  const email = EmailAcs.create('suite')
    .configure({
      connectionString: connectionStringOf(api.url()),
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
