import { afterAll, beforeAll, describe, test, type TestContext } from 'vitest';
import { strict as assert } from 'node:assert';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  EmailAuthenticationError,
  EmailInvalidError,
  EmailProviderError,
  EmailQuotaError,
  EmailRejectedError,
  EmailTimeoutError,
  EmailUnavailableError,
  type EmailBase,
  type EmailErrorClass,
  type EmailMessage,
} from '@leyyo/email';

/** A failure the suite asks a driver to fake, by the error class it must come out as. */
export type EmailSuiteFailure =
  'unavailable' | 'authentication' | 'quota' | 'timeout' | 'rejected' | 'provider';

/**
 * A field of the suite's full message that a driver may refuse because its provider cannot take
 * it (DirectMail has no `cc` and no attachments over its API; SMTP has no stored templates).
 */
export type EmailSuiteRefusal = 'cc' | 'bcc' | 'reply-to' | 'attachments' | 'headers' | 'template';

/** A connected e-mail connection for the suite, with what the suite may do with it. */
export interface EmailSuiteTarget {
  /** The connection, open. The suite closes it at the end. */
  readonly email: EmailBase;
  /**
   * Three addresses the suite sends to (`to`, `cc`, `bcc`): the inboxes of a test server or the
   * sandbox addresses of a provider. `.example` addresses by default.
   */
  readonly recipients?: readonly [string, string, string];
  /** The sender of the suite's messages; the connection's own `from` when missing. */
  readonly from?: string;
  /**
   * Makes the next delivery fail with the error the driver's library gives for `failure`; leave it
   * out when the driver cannot fake it, and the error tests are skipped.
   */
  readonly failNext?: (failure: EmailSuiteFailure) => void;
  /**
   * How many messages the driver delivered so far; leave it out when the server cannot tell, and
   * the suite only checks the error of an invalid message.
   */
  readonly deliveries?: () => number;
  /**
   * The fields of the suite's full message the driver refuses with `EmailInvalidError` before the
   * call, as its provider cannot take them: the full message leaves them out, and the suite checks
   * that each one is refused with its `field`. None when missing.
   */
  readonly refuses?: readonly EmailSuiteRefusal[];
  /**
   * The id of the template the suite sends with, for a driver that takes templates: a template of
   * the test account, or any id the fake accepts. `welcome` when missing; a driver whose provider
   * numbers its templates gives a number.
   */
  readonly templateId?: string;
  /**
   * Whether the suite's template message carries a subject, for a provider that needs one next to
   * a template (Tencent). Without one when missing.
   */
  readonly templateSubject?: boolean;
  /** Removes what the suite left behind, after the connection was closed. */
  readonly dispose?: () => Promise<void>;
}

/** Opens a connection for the suite. */
export type EmailSuiteFactory = () => Promise<EmailSuiteTarget>;

/** The error class each failure must come out as. */
const FAILURES: readonly (readonly [EmailSuiteFailure, EmailErrorClass])[] = [
  ['authentication', EmailAuthenticationError],
  ['quota', EmailQuotaError],
  ['timeout', EmailTimeoutError],
  ['rejected', EmailRejectedError],
  ['provider', EmailProviderError],
  ['unavailable', EmailUnavailableError],
];

/** The recipients when the target gives none (RFC 2606). */
const RECIPIENTS: readonly [string, string, string] = [
  'zofia.wojcik@MAIL.example',
  'lars.ostergaard@velo.example',
  'audit@velo.example',
];

/**
 * The behaviour every e-mail driver must have: `emailSuite(3, async () => ({ email, ... }))`.
 * It sends a message with every field and gets an id; refuses an invalid message before the
 * driver; maps the library's errors (with `failNext`); and fails a send after `close`.
 */
export function emailSuite(file: number, create: EmailSuiteFactory): void {
  const n = String(file);
  let target: EmailSuiteTarget | undefined;

  /** The target, once `beforeAll` opened it. */
  const opened = (): EmailSuiteTarget => {
    assert.ok(target !== undefined, 'the factory of emailSuite gave no connection');
    return target;
  };

  /** The fields of the full message the driver refuses. */
  const refused = (): readonly EmailSuiteRefusal[] => opened().refuses ?? [];

  /**
   * A message of the suite to the three recipients, with `extra` over it; without the copies the
   * driver refuses.
   */
  const message = (extra: Partial<EmailMessage> = {}): EmailMessage => {
    const { recipients = RECIPIENTS, from } = opened();
    const [to, cc, bcc] = recipients;
    return {
      ...(from === undefined ? {} : { from }),
      to: { address: to, name: 'Zofia Wójcik' },
      ...(refused().includes('cc') ? {} : { cc: `Lars Østergaard <${cc}>` }),
      ...(refused().includes('bcc') ? {} : { bcc: [bcc] }),
      subject: 'Your rental is ready',
      text: 'Your bike waits at the branch.',
      ...extra,
    };
  };

  /** A message of the suite with a template instead of its own content. */
  const templated = (): EmailMessage => {
    const { to, cc, bcc, from } = message();
    const { templateId = 'welcome', templateSubject = false } = opened();
    return {
      ...(from === undefined ? {} : { from }),
      to,
      ...(cc === undefined ? {} : { cc }),
      ...(bcc === undefined ? {} : { bcc }),
      ...(templateSubject ? { subject: 'Your rental is ready' } : {}),
      template: { id: templateId, data: { name: 'Zofia', rental: 'R-1001', bikes: 2 } },
    };
  };

  /** Every field of the full message, the refused ones included. */
  const full = (): Partial<EmailMessage> => {
    const [, cc, bcc] = opened().recipients ?? RECIPIENTS;
    return {
      cc: `Lars Østergaard <${cc}>`,
      bcc: [bcc],
      replyTo: 'Velo Support <support@velo.example>',
      html: '<p>Your bike waits at the <b>branch</b>.</p><img src="cid:logo">',
      attachments: [
        { filename: 'rental.txt', content: 'Rental R-1001', contentType: 'text/plain' },
        {
          filename: 'logo.png',
          content: new Uint8Array([137, 80, 78, 71]),
          contentType: 'image/png',
          contentId: 'logo',
        },
      ],
      headers: { 'X-Rental-Id': 'R-1001' },
      tags: ['rental'],
    };
  };

  /** The key of a refused field in a message. */
  const keyOf = (field: EmailSuiteRefusal): keyof EmailMessage =>
    field === 'reply-to' ? 'replyTo' : field;

  /** [n.1.4]: a message with a template of the provider is sent, unless the driver refuses it. */
  const sendsTemplate = async (context: TestContext): Promise<void> => {
    if (refused().includes('template')) {
      context.skip();
      return;
    }
    const sent = await opened().email.send(templated());
    assert.equal(typeof sent.messageId, 'string');
    assert.notEqual(sent.messageId, '');
  };

  /** [n.1.5]: a template with a body, or a template without an id, never reaches the driver. */
  const refusesTemplateWithBody = async (): Promise<void> => {
    const { email, deliveries } = opened();
    const before = deliveries?.();
    const cases: readonly (readonly [string, EmailMessage])[] = [
      ['body', { ...templated(), text: 'Your bike waits at the branch.' }],
      ['body', { ...templated(), html: '<p>Hello</p>' }],
      ['template', { ...templated(), template: { id: ' ' } }],
    ];
    for (const [field, invalid] of cases) {
      const e = await testTool.rejectionOf(email.send(invalid));
      assert.ok(e instanceof EmailInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(deliveries?.(), before);
  };

  beforeAll(async () => {
    target = await create();
  });

  afterAll(async () => {
    if (target === undefined) {
      return;
    }
    await target.email.close();
    await target.dispose?.();
  });

  describe(`[${n}.1] send`, () => {
    test(`[${n}.1.1] sends every field and answers an id and the accepted addresses`, async () => {
      const { email, recipients = RECIPIENTS } = opened();
      const left = new Set(refused().map((f) => keyOf(f)));
      const fields = Object.fromEntries(
        Object.entries(full()).filter(([key]) => !left.has(key as keyof EmailMessage)),
      ) as Partial<EmailMessage>;
      const sent = await email.send(message(fields));
      assert.equal(typeof sent.messageId, 'string');
      assert.notEqual(sent.messageId, '');
      // Addresses only, their domains in lower case; the refused copies are not sent.
      const [to, cc, bcc] = recipients;
      const expected = [
        to,
        ...(refused().includes('cc') ? [] : [cc]),
        ...(refused().includes('bcc') ? [] : [bcc]),
      ];
      const lower = expected.map((r) => r.replace(/@.*$/, (d) => d.toLowerCase()));
      testMatch.same([...sent.accepted].sort(), [...lower].sort());
    });

    test(`[${n}.1.2] sends a text only and an HTML only message`, async () => {
      const { email } = opened();
      const text = await email.send(message({ subject: 'Text only' }));
      assert.notEqual(text.messageId, '');
      const { to, from } = message();
      const html = await email.send({
        ...(from === undefined ? {} : { from }),
        to,
        subject: 'HTML only',
        html: '<p>Hello</p>',
      });
      assert.notEqual(html.messageId, '');
    });

    test(`[${n}.1.3] refuses the fields its provider cannot take, before the call`, async () => {
      const { email, deliveries } = opened();
      const before = deliveries?.();
      const fields = full();
      for (const field of refused()) {
        const key = keyOf(field);
        const refusedMessage = field === 'template' ? templated() : message({ [key]: fields[key] });
        const e = await testTool.rejectionOf(email.send(refusedMessage));
        assert.ok(e instanceof EmailInvalidError, `${field}: ${String(e)}`);
        assert.equal(e.params['field'], field);
      }
      assert.equal(deliveries?.(), before);
    });

    test(`[${n}.1.4] sends a message with a template of the provider`, sendsTemplate);

    test(`[${n}.1.5] refuses a template with a body before the driver`, refusesTemplateWithBody);
  });

  describe(`[${n}.2] invalid messages`, () => {
    test(`[${n}.2.1] refuses an invalid message before the driver`, async () => {
      const { email, deliveries } = opened();
      const before = deliveries?.();
      const cases: readonly (readonly [string, EmailMessage])[] = [
        ['to', message({ to: [], cc: [], bcc: [] })],
        ['to', message({ to: 'not-an-address' })],
        ['subject', message({ subject: ' ' })],
        ['subject', message({ subject: 'Hi\r\nBcc: someone@mail.example' })],
        ['body', message({ text: '' })],
        ['headers', message({ headers: { Bcc: 'someone@mail.example' } })],
        ['headers', message({ headers: { 'X-Note': 'a\nb' } })],
        ['attachments', message({ attachments: [{ filename: ' ', content: 'x' }] })],
      ];
      for (const [field, invalid] of cases) {
        const e = await testTool.rejectionOf(email.send(invalid));
        assert.ok(e instanceof EmailInvalidError, `${field}: ${String(e)}`);
        assert.equal(e.params['field'], field);
      }
      assert.equal(deliveries?.(), before);
    });
  });

  describe(`[${n}.3] errors`, () => {
    test(`[${n}.3.1] every failure of the library comes out as its class`, async () => {
      const { email, failNext } = opened();
      // A driver that cannot fake its failures leaves them to its own tests.
      const failures = failNext === undefined ? [] : FAILURES;
      for (const [failure, cls] of failures) {
        failNext?.(failure);
        const e = await testTool.rejectionOf(email.send(message()));
        assert.ok(e instanceof cls, `${failure}: ${String(e)}`);
      }
      assert.equal(email.isConnected, true);
    });
  });

  describe(`[${n}.4] closed`, () => {
    test(`[${n}.4.1] a send after close fails as unavailable`, async () => {
      const { email } = opened();
      await email.close();
      assert.equal(email.isConnected, false);
      await assert.rejects(email.send(message()), EmailUnavailableError);
    });
  });
}
