import { EmailCloudflare } from '@leyyo/email-cloudflare';
import { emailSuite, type EmailSuiteFailure } from '@leyyo/email/testing/suite';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { ACCOUNT_ID, errorOf, sentOf } from './cloudflare-api.ts';

/** Cloudflare's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<EmailSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(403, 10102),
  quota: errorOf(429, 10004),
  timeout: 'hang',
  rejected: errorOf(400, 10202),
  provider: errorOf(500, 10002),
  unavailable: errorOf(503, 10100),
};

const api = useFakeApi(() => sentOf(api.delivered));

// The behaviour of every driver, against a fake of Cloudflare's Email Sending API.
emailSuite(1, async () => {
  attachFetch();
  const email = EmailCloudflare.create('suite')
    .configure({
      apiToken: 'cf-token',
      accountId: ACCOUNT_ID,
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
