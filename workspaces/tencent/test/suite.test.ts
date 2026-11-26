import { EmailTencent } from '@leyyo/email-tencent';
import { emailSuite, type EmailSuiteFailure } from '@leyyo/email/testing/suite';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf } from './tencent-api.ts';

/** Tencent's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<EmailSuiteFailure, FakeAnswer>> = {
  authentication: errorOf('AuthFailure.SignatureFailure'),
  quota: errorOf('FailedOperation.ExceedSendLimit'),
  timeout: 'hang',
  rejected: errorOf('FailedOperation.EmailAddrInBlacklist'),
  provider: errorOf('InternalError'),
  unavailable: { status: 503, body: 'Service Unavailable' },
};

const api = useFakeApi(() => sentOf(api.delivered));

// The behaviour of every driver, against a fake of Tencent Cloud SES's API 3.0.
emailSuite(1, async () => {
  attachFetch();
  const email = EmailTencent.create('suite')
    .configure({
      ...KEYS,
      region: 'ap-singapore',
      endpoint: api.url(),
      from: 'Velo <noreply@velo.example>',
      callTimeoutMs: 1000,
    })
    .attach();
  await email.connect();
  return {
    email,
    // Tencent numbers its templates and needs a subject next to one.
    templateId: '100091',
    templateSubject: true,
    failNext: (failure) => api.next.push(FAILURES[failure]),
    deliveries: () => api.delivered,
  };
});
