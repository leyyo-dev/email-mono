import { describe, onTestFinished, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, transportPolicy } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { emails } from '@leyyo/email';
import { emailTransportCheck } from '@leyyo/email-testing';
import { EMAIL_SENDGRID_CONFIG, EmailSendgrid } from '@leyyo/email-sendgrid';

describe('transport policy (common-1660)', () => {
  test('[email-t278] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = emailTransportCheck({
      kind: 'sendgrid',
      attach: (name, address, insecure) =>
        EmailSendgrid.named(name).configure({ apiKey: 'k', baseUrl: address, insecure }).attach(),
    });
    assert.equal(accepted.length, 1);
  });

  test('[email-t264] EMAIL_SENDGRID_INSECURE_REASON gives a config its exception when it is read at start; without it the address is refused', () => {
    onTestFinished(() => {
      emails.$testReset();
      config.$testReset();
      transportPolicy.$testReset();
    });
    const load = (extra: Record<string, string>): void => {
      config.$testReset();
      emails.$testReset();
      config.load({
        sources: [
          testTool.source({
            DEPLOY_ENV: 'production',
            EMAIL_SENDGRID_API_KEY: 'k',
            EMAIL_SENDGRID_BASE_URL: 'http://api.vendor.example',
            ...extra,
          }),
        ],
      });
    };
    load({});
    assert.equal(
      testTool.codeOf(() =>
        EmailSendgrid.configure(EMAIL_SENDGRID_CONFIG).attach().$leyyo.options(),
      ),
      'leyyo.core.transport.refused',
    );
    load({ EMAIL_SENDGRID_INSECURE_REASON: 'a fake of the provider on a closed network' });
    EmailSendgrid.configure(EMAIL_SENDGRID_CONFIG).attach().$leyyo.options();
    testMatch.like(transportPolicy.exceptions(), [
      { kind: 'sendgrid', name: 'main', reason: 'a fake of the provider on a closed network' },
    ]);
  });
});
