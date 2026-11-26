import { EmailScaleway } from '@leyyo/email-scaleway';
import { emailSuite, type EmailSuiteFailure } from '@leyyo/email/testing/suite';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, PROJECT_ID, sentOf } from './scaleway-api.ts';

/** Scaleway's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<EmailSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(401, 'denied_authentication'),
  quota: errorOf(403, 'quotas_exceeded'),
  timeout: 'hang',
  rejected: errorOf(400, 'invalid_arguments'),
  provider: errorOf(500, 'unknown'),
  unavailable: errorOf(503, 'unknown'),
};

const api = useFakeApi(() => sentOf(api.delivered, 3));

// The behaviour of every driver, against a fake of Scaleway's Transactional Email API.
emailSuite(1, async () => {
  attachFetch();
  const email = EmailScaleway.create('suite')
    .configure({
      secretKey: 'scw-secret',
      projectId: PROJECT_ID,
      baseUrl: api.url(),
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
