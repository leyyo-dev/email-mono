import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, connections, testResets } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { EmailHost, emails } from '@leyyo/email';
import { FAKE_CREDENTIALS } from './ses-api.ts';

/** Whether the SDK module was loaded, and how many clients it made. */
const sdk = vi.hoisted(() => ({ isLoaded: false, clients: 0, sends: 0 }));

// A stand-in of the SES module of the AWS SDK that tells when it is loaded; no API is needed.
vi.mock('@aws-sdk/client-sesv2', () => {
  sdk.isLoaded = true;
  class SESv2Client {
    constructor() {
      sdk.clients += 1;
    }
    send(): Promise<{ MessageId: string }> {
      sdk.sends += 1;
      return Promise.resolve({ MessageId: 'lazy-1' });
    }
    readonly config = { credentials: () => Promise.resolve({}) };
    destroy(): void {
      // Nothing to close.
    }
  }
  class SendEmailCommand {
    constructor(readonly input: unknown) {}
  }
  return { SESv2Client, SendEmailCommand };
});

afterEach(async () => {
  connections.$testReset();
  emails.$testReset();
  config.$testReset();
  await testResets.$testRun();
});

describe('an SES connection opened on its first send', () => {
  test('[email-t251] the AWS SDK loads only when the connection opens; EMAIL_EAGER opens it at start', async () => {
    const { EmailSes } = await import('@leyyo/email-ses');
    const options = {
      region: 'eu-west-1',
      ...FAKE_CREDENTIALS,
      from: 'noreply@velo.example',
    };
    config.load({ sources: [testTool.source()] });
    const lazy = EmailSes.configure(options).attach();
    const host = new EmailHost();
    await host.connect();
    assert.equal(sdk.isLoaded, false);
    const sent = await lazy.send({ to: 'ada@mail.example', subject: 'Hi', text: 'Hi' });
    assert.equal(sent.messageId, 'lazy-1');
    assert.equal(sdk.isLoaded, true);
    assert.deepEqual([sdk.clients, sdk.sends], [1, 1]);
    await host.close();

    connections.$testReset();
    emails.$testReset();
    config.$testReset();
    config.load({ sources: [testTool.source({ EMAIL_EAGER: 'true' })] });
    const eager = EmailSes.configure(options).attach();
    const again = new EmailHost();
    await again.connect();
    assert.equal(eager.isConnected, true);
    assert.equal(sdk.clients, 2);
    await again.close();
  });
});
