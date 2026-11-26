import { EmailResend } from '@leyyo/email-resend';
import { emailSuite, type EmailSuiteFailure } from '@leyyo/email/testing/suite';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';

/** Resend's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<EmailSuiteFailure, FakeAnswer>> = {
  authentication: { status: 401, body: { statusCode: 401, name: 'missing_api_key' } },
  quota: { status: 429, body: { statusCode: 429, name: 'rate_limit_exceeded' } },
  timeout: 'hang',
  rejected: { status: 422, body: { statusCode: 422, name: 'validation_error' } },
  provider: { status: 500, body: { statusCode: 500, name: 'application_error' } },
  unavailable: { status: 503, body: { statusCode: 503, name: 'service_unavailable' } },
};

const api = useFakeApi(() => ({ body: { id: `re_${String(api.delivered)}` } }));

// The behaviour of every driver, against a fake of Resend's API.
emailSuite(1, async () => {
  attachFetch();
  const email = EmailResend.create('suite')
    .configure({
      apiKey: 're_test',
      baseUrl: api.url(),
      from: 'Velo <noreply@velo.example>',
      callTimeoutMs: 1000,
    })
    .attach();
  await email.connect();
  return {
    email,
    failNext: (failure) => api.next.push(FAILURES[failure]),
    deliveries: () => api.delivered,
  };
});
