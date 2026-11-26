import { EmailGmail } from '@leyyo/email-gmail';
import { emailSuite, type EmailSuiteFailure } from '@leyyo/email/testing/suite';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { gmailErrorOf, KEY_JSON, sentOf } from './gmail-api.ts';
import { useFakeGoogle } from './google-auth.ts';

/** Gmail's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<EmailSuiteFailure, FakeAnswer>> = {
  authentication: gmailErrorOf(403, 'insufficientPermissions', 'PERMISSION_DENIED'),
  quota: gmailErrorOf(429, 'rateLimitExceeded', 'RESOURCE_EXHAUSTED'),
  timeout: 'hang',
  rejected: gmailErrorOf(400, 'invalidArgument', 'INVALID_ARGUMENT'),
  provider: gmailErrorOf(500, 'backendError'),
  unavailable: gmailErrorOf(503, 'backendError', 'UNAVAILABLE'),
};

useFakeGoogle();
const gmail = useFakeApi(() => sentOf(gmail.delivered));

// The behaviour of every driver, against a fake auth of @leyyo/cloud-gcp and a fake Gmail API.
emailSuite(1, async () => {
  attachFetch();
  const email = EmailGmail.create('suite')
    .configure({
      credentialsJson: KEY_JSON,
      apiUrl: gmail.url(),
      from: 'Velo <noreply@velo.example>',
      callTimeoutMs: 1000,
    })
    .attach();
  await email.connect();
  return {
    email,
    // No stored templates over its API.
    refuses: ['template'],
    failNext: (failure) => gmail.next.push(FAILURES[failure]),
    deliveries: () => gmail.delivered,
  };
});
