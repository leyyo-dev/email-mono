import { EmailGmail } from '@leyyo/email-gmail';
import { emailSuite, type EmailSuiteFailure } from '@leyyo/email/testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { CLIENT_EMAIL, gmailErrorOf, PRIVATE_KEY, sentOf, tokenOf } from './gmail-api.ts';

/** Gmail's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<EmailSuiteFailure, FakeAnswer>> = {
  authentication: gmailErrorOf(403, 'insufficientPermissions', 'PERMISSION_DENIED'),
  quota: gmailErrorOf(429, 'rateLimitExceeded', 'RESOURCE_EXHAUSTED'),
  timeout: 'hang',
  rejected: gmailErrorOf(400, 'invalidArgument', 'INVALID_ARGUMENT'),
  provider: gmailErrorOf(500, 'backendError'),
  unavailable: gmailErrorOf(503, 'backendError', 'UNAVAILABLE'),
};

const google = useFakeApi((request) => tokenOf(request, google.delivered));
const gmail = useFakeApi(() => sentOf(gmail.delivered));

// The behaviour of every driver, against fakes of Google's token endpoint and of the Gmail API.
emailSuite(1, async () => {
  attachFetch();
  const email = EmailGmail.create('suite')
    .configure({
      clientEmail: CLIENT_EMAIL,
      privateKey: PRIVATE_KEY,
      tokenUrl: google.url(),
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
