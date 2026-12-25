import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, connections, testResets } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { EmailHost, emails } from '@leyyo/email';
import { KEYS } from './oracle-api.ts';

/** The modules loaded so far, and how many clients the SDK made. */
const loaded = vi.hoisted(() => ({ modules: new Set<string>(), clients: 0 }));

// Stand-ins of the OCI SDK and MailComposer that tell when they are loaded; no API is needed.
vi.mock('oci-common', () => {
  loaded.modules.add('oci-common');
  /** Takes what the driver gives and keeps it. */
  class Stub {
    readonly given: unknown[];
    constructor(...given: unknown[]) {
      this.given = given;
    }
  }
  return {
    default: {
      SimpleAuthenticationDetailsProvider: Stub,
      MaxAttemptsTerminationStrategy: Stub,
      CircuitBreaker: Stub,
      DefaultRequestSigner: Stub,
      FetchHttpClient: Stub,
    },
  };
});
vi.mock('oci-emaildataplane', () => {
  loaded.modules.add('oci-emaildataplane');
  class EmailDPClient {
    regionId = '';
    endpoint = '';
    constructor() {
      loaded.clients += 1;
    }
    submitRawEmail(): Promise<unknown> {
      return Promise.resolve({ emailRawSubmittedResponse: { envelopeId: 'lazy-1' } });
    }
    close(): void {
      // Nothing to close.
    }
  }
  const requests = { SubmitRawEmailRequest: { ContentType: { MessageRfc822: 'message/rfc822' } } };
  return { EmailDPClient, requests };
});
vi.mock('nodemailer/lib/mail-composer', () => {
  loaded.modules.add('mail-composer');
  class MailComposer {
    compile(): { build(): Promise<Buffer> } {
      return { build: () => Promise.resolve(Buffer.from('Subject: Hi\r\n\r\nHi')) };
    }
  }
  return { default: MailComposer };
});

afterEach(async () => {
  connections.$testReset();
  emails.$testReset();
  config.$testReset();
  await testResets.$testRun();
});

describe('an OCI Email Delivery connection opened on its first send', () => {
  test('[email-t252] the OCI SDK and MailComposer load only when the connection opens; EMAIL_ORACLE_EAGER opens it at start', async () => {
    const { EMAIL_ORACLE_CONFIG, EmailOracle } = await import('@leyyo/email-oracle');
    config.load({ sources: [testTool.source()] });
    const lazy = EmailOracle.configure({ ...KEYS, from: 'noreply@velo.example' }).attach();
    const host = new EmailHost();
    await host.connect();
    assert.deepEqual([...loaded.modules], []);
    const sent = await lazy.send({ to: 'ada@mail.example', subject: 'Hi', text: 'Hi' });
    assert.equal(sent.messageId, 'lazy-1');
    assert.deepEqual([...loaded.modules].sort(), [
      'mail-composer',
      'oci-common',
      'oci-emaildataplane',
    ]);
    assert.equal(loaded.clients, 1);
    await host.close();

    connections.$testReset();
    emails.$testReset();
    config.$testReset();
    config.load({
      sources: [
        testTool.source({
          EMAIL_ORACLE_TENANCY_ID: KEYS.tenancyId,
          EMAIL_ORACLE_USER_ID: KEYS.userId,
          EMAIL_ORACLE_FINGERPRINT: KEYS.fingerprint,
          EMAIL_ORACLE_PRIVATE_KEY: KEYS.privateKey,
          EMAIL_ORACLE_REGION: KEYS.region,
          EMAIL_ORACLE_COMPARTMENT_ID: KEYS.compartmentId,
          EMAIL_ORACLE_EAGER: 'true',
        }),
      ],
    });
    const eager = EmailOracle.configure(EMAIL_ORACLE_CONFIG).attach();
    const again = new EmailHost();
    await again.connect();
    assert.equal(eager.isConnected, true);
    assert.equal(loaded.clients, 2);
    await again.close();
  });
});
