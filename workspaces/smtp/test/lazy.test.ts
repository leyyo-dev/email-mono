import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, connections, testResets } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { EmailHost, emails } from '@leyyo/email';

/** Whether nodemailer was loaded, and how many transports it made. */
const library = vi.hoisted(() => ({ isLoaded: false, transports: 0 }));

// A stand-in of nodemailer that tells when it is loaded; no SMTP server is needed.
vi.mock('nodemailer', () => {
  library.isLoaded = true;
  const createTransport = (): unknown => {
    library.transports += 1;
    return {
      verify: () => Promise.resolve(true),
      use: () => undefined,
      close: () => undefined,
      sendMail: () =>
        Promise.resolve({ messageId: '<lazy@velo.example>', accepted: ['ada@mail.example'] }),
    };
  };
  return { default: { createTransport } };
});

afterEach(async () => {
  connections.$testReset();
  emails.$testReset();
  config.$testReset();
  await testResets.$testRun();
});

describe('an SMTP connection opened on its first send', () => {
  test('[email-t250] nodemailer loads only when the connection opens, not from the main entry; EMAIL_SMTP_EAGER opens it at start', async () => {
    const driver = await import('@leyyo/email-smtp');
    const { EMAIL_SMTP_CONFIG, EmailSmtp } = driver;
    assert.equal('nodemailer' in driver, false);
    config.load({ sources: [testTool.source({ EMAIL_SMTP_HOST: 'smtp.velo.example' })] });
    const lazy = EmailSmtp.configure(EMAIL_SMTP_CONFIG).attach();
    const host = new EmailHost();
    await host.connect();
    assert.equal(library.isLoaded, false);
    assert.equal(lazy.isConnected, false);
    const sent = await lazy.send({
      from: 'noreply@velo.example',
      to: 'ada@mail.example',
      subject: 'Hi',
      text: 'Hi',
    });
    assert.equal(sent.messageId, '<lazy@velo.example>');
    assert.equal(library.isLoaded, true);
    assert.equal(library.transports, 1);
    await host.close();

    connections.$testReset();
    emails.$testReset();
    config.$testReset();
    config.load({
      sources: [
        testTool.source({ EMAIL_SMTP_HOST: 'smtp.velo.example', EMAIL_SMTP_EAGER: 'true' }),
      ],
    });
    const eager = EmailSmtp.configure(EMAIL_SMTP_CONFIG).attach();
    assert.equal(eager.$leyyo.isEager(), true);
    const again = new EmailHost();
    await again.connect();
    assert.equal(eager.isConnected, true);
    assert.equal(library.transports, 2);
    await again.close();
    // The library comes from /sdk.
    const sdk = await import('@leyyo/email-smtp/sdk');
    assert.equal(typeof sdk.nodemailer.createTransport, 'function');
  });
});
