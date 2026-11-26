import { EmailSmtp } from '@leyyo/email-smtp';
import { emailSuite, type EmailSuiteFailure } from '@leyyo/email/testing/suite';
import { startSmtp, type TestFailure } from './smtp-server.ts';

/** The reply of the test server for each failure the suite asks for. */
const FAILURES: Readonly<Record<Exclude<EmailSuiteFailure, 'timeout'>, TestFailure>> = {
  authentication: { at: 'mail-from', code: 530, text: '5.7.0 Authentication required' },
  quota: { at: 'data', code: 552, text: '5.2.2 Mailbox full' },
  rejected: { at: 'data', code: 554, text: '5.7.1 Message refused' },
  provider: { at: 'data', code: 500, text: '5.5.2 Syntax error' },
  unavailable: { at: 'data', code: 421, text: '4.3.2 Service shutting down' },
};

// The behaviour of every driver, against an in-process SMTP server.
emailSuite(1, async () => {
  const server = await startSmtp({ login: { user: 'velo', password: 'Fener77!!' } });
  const email = EmailSmtp.create('suite')
    .configure({
      host: '127.0.0.1',
      port: server.port,
      user: 'velo',
      password: 'Fener77!!',
      from: 'Velo <noreply@velo.example>',
      callTimeoutMs: 1000,
    })
    .attach();
  await email.connect();
  return {
    email,
    // No stored templates over its API.
    refuses: ['template'],
    failNext: (failure) => {
      if (failure === 'timeout') {
        server.isHanging = true;
        return;
      }
      server.isHanging = false;
      server.failNext = FAILURES[failure];
    },
    deliveries: () => server.mails.length,
    dispose: () => server.close(),
  };
});
