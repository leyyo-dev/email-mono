import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { awsCredentials } from '@leyyo/cloud-aws';
import {
  config,
  envSource,
  logger,
  registry,
  Sealed,
  BaseError,
  ServiceUnavailableError,
} from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  EmailAuthenticationError,
  EmailInvalidError,
  EmailProviderError,
  EmailQuotaError,
  EmailRejectedError,
  EmailUnavailableError,
  emails,
  type EmailErrorClass,
  type EmailMessage,
} from '@leyyo/email';
import { EMAIL_SES_CONFIG, EmailSes, EmailSesConfig } from '@leyyo/email-ses';
import { useFakeApi } from './fake-api.ts';
import { answerOf, errorOf, FAKE_CREDENTIALS } from './ses-api.ts';

const api = useFakeApi(() => answerOf(1));

afterEach(() => {
  emails.$testReset();
  api.next.length = 0;
});

/** An SES connection to the fake API, open. */
async function connected(configurationSetName?: string): Promise<EmailSes> {
  const email = EmailSes.configure({
    region: 'eu-west-1',
    ...FAKE_CREDENTIALS,
    endpoint: api.url(),
    from: 'noreply@velo.example',
    configurationSetName,
  }).attach();
  await email.connect();
  return email;
}

const MESSAGE: EmailMessage = {
  from: 'Velo Rentals <noreply@velo.example>',
  to: [{ address: 'zofia.wojcik@MAIL.example', name: 'Zofia Wójcik' }, 'ada@mail.example'],
  cc: 'lars.ostergaard@velo.example',
  bcc: 'audit@velo.example',
  replyTo: 'support@velo.example',
  subject: 'Your rental is ready',
  text: 'Your bike waits.',
  html: '<p>Your bike waits.</p><img src="cid:logo">',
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
  tags: ['rental', 'kind=receipt'],
};

/** A message with a template of the provider instead of its own content. */
const TEMPLATED: EmailMessage = {
  from: 'Velo Rentals <noreply@velo.example>',
  to: 'zofia.wojcik@mail.example',
  template: { id: 'welcome', data: { name: 'Zofia', bikes: 2 } },
};

describe('the request', () => {
  test('[email-t187] signs SendEmail of the API v2 and answers MessageId', async () => {
    const before = api.requests().length;
    const email = await connected('receipts');
    const sent = await email.send(MESSAGE);
    // No call at connect.
    assert.equal(api.requests().length, before + 1);
    testMatch.same(sent, {
      messageId: '0100019a-ses-1',
      accepted: [
        'zofia.wojcik@mail.example',
        'ada@mail.example',
        'lars.ostergaard@velo.example',
        'audit@velo.example',
      ],
    });
    const request = api.requests().at(-1);
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/v2/email/outbound-emails');
    assert.match(
      String(request.headers.authorization),
      /^AWS4-HMAC-SHA256 Credential=AKIDVELOEXAMPLE\/\d{8}\/eu-west-1\/ses\/aws4_request, /,
    );
    testMatch.same(request.body, {
      FromEmailAddress: '"Velo Rentals" <noreply@velo.example>',
      Destination: {
        // A name that is not ASCII goes as an encoded word.
        ToAddresses: [
          `=?UTF-8?B?${Buffer.from('Zofia Wójcik').toString('base64')}?= <zofia.wojcik@mail.example>`,
          'ada@mail.example',
        ],
        CcAddresses: ['lars.ostergaard@velo.example'],
        BccAddresses: ['audit@velo.example'],
      },
      ReplyToAddresses: ['support@velo.example'],
      Content: {
        Simple: {
          Subject: { Data: 'Your rental is ready', Charset: 'UTF-8' },
          Body: {
            Text: { Data: 'Your bike waits.', Charset: 'UTF-8' },
            Html: { Data: '<p>Your bike waits.</p><img src="cid:logo">', Charset: 'UTF-8' },
          },
          Headers: [{ Name: 'X-Rental-Id', Value: 'R-1001' }],
          Attachments: [
            {
              FileName: 'rental.txt',
              RawContent: Buffer.from('Rental R-1001').toString('base64'),
              ContentType: 'text/plain',
            },
            {
              FileName: 'logo.png',
              RawContent: 'iVBORw==',
              ContentType: 'image/png',
              ContentDisposition: 'INLINE',
              ContentId: 'logo',
            },
          ],
        },
      },
      EmailTags: [
        { Name: 'rental', Value: 'true' },
        { Name: 'kind', Value: 'receipt' },
      ],
      ConfigurationSetName: 'receipts',
    });
  });

  test('[email-t188] a message to bcc only is sent; an answer without an id fails', async () => {
    const email = await connected();
    await email.send({ to: [], bcc: 'audit@velo.example', subject: 'Hi', text: 'Hello' });
    testMatch.like(api.requests().at(-1)?.body, {
      Destination: { BccAddresses: ['audit@velo.example'] },
    });
    api.next.push({ body: {} });
    await assert.rejects(
      email.send({ to: 'zofia.wojcik@mail.example', subject: 'Hi', text: 'Hello' }),
      EmailProviderError,
    );
  });

  test('[email-t189] a template goes as Content.Template by name or ARN, its data as JSON; a subject is refused', async () => {
    const email = await connected();
    await email.send({ ...TEMPLATED, headers: { 'X-Rental-Id': 'R-1001' } });
    let body = api.requests().at(-1)?.body as Record<string, unknown>;
    testMatch.same(body['Content'], {
      Template: {
        TemplateName: 'welcome',
        TemplateData: '{"name":"Zofia","bikes":2}',
        Headers: [{ Name: 'X-Rental-Id', Value: 'R-1001' }],
      },
    });
    const arn = 'arn:aws:ses:eu-west-1:123456789012:template/welcome';
    await email.send({ ...TEMPLATED, template: { id: arn } });
    body = api.requests().at(-1)?.body as Record<string, unknown>;
    testMatch.same(body['Content'], { Template: { TemplateArn: arn, TemplateData: '{}' } });
    const before = api.requests().length;
    const e = await testTool.rejectionOf(email.send({ ...TEMPLATED, subject: 'Welcome' }));
    assert.ok(e instanceof EmailInvalidError);
    assert.equal(e.params['field'], 'subject');
    assert.equal(api.requests().length, before);
  });
});

describe('errors', () => {
  test('[email-t190] the names of SES and AWS first, then the status; the name is the reason', async () => {
    const email = await connected();
    const cases: [number, string, EmailErrorClass][] = [
      [400, 'MessageRejected', EmailRejectedError],
      [400, 'BadRequestException', EmailRejectedError],
      [400, 'MailFromDomainNotVerifiedException', EmailAuthenticationError],
      [400, 'AccountSuspendedException', EmailAuthenticationError],
      [404, 'NotFoundException', EmailAuthenticationError],
      [403, 'UnrecognizedClientException', EmailAuthenticationError],
      [403, 'SignatureDoesNotMatch', EmailAuthenticationError],
      [403, 'AccessDeniedException', EmailAuthenticationError],
      [429, 'TooManyRequestsException', EmailQuotaError],
      [400, 'LimitExceededException', EmailQuotaError],
      [400, 'SendingPausedException', EmailQuotaError],
      [400, 'ThrottlingException', EmailQuotaError],
      [503, 'ServiceUnavailable', EmailUnavailableError],
      [500, 'InternalFailure', EmailProviderError],
      [422, 'SomethingNewException', EmailRejectedError],
      [502, 'SomethingNewException', EmailUnavailableError],
    ];
    for (const [status, name, cls] of cases) {
      api.next.push(errorOf(status, name));
      const e = await testTool.rejectionOf(email.send(MESSAGE));
      assert.ok(e instanceof cls, `${String(status)} ${name}: ${String(e)}`);
      // The name of the service's error is the reason a caller sees (email-22).
      assert.equal(e.params['reason'], name);
    }
  });

  test('[email-t191] a server nothing listens on is unavailable', async () => {
    const email = EmailSes.configure({
      region: 'eu-west-1',
      ...FAKE_CREDENTIALS,
      endpoint: 'http://127.0.0.1:9',
    }).attach();
    await email.connect();
    await assert.rejects(
      email.send({
        from: 'noreply@velo.example',
        to: 'zofia.wojcik@mail.example',
        subject: 'Hi',
        text: 'Hello',
      }),
      EmailUnavailableError,
    );
  });
});

describe('the options of .native(...)', () => {
  test('[email-t320] an endpoint and a retry strategy never replace the driver’s: no other host gets the mail, no send goes twice', async () => {
    const lines = logger.$testCapture();
    const token = { getRetryCount: () => 0, getRetryDelay: () => 0 };
    const strategy = {
      acquireInitialRetryToken: () => Promise.resolve(token),
      refreshRetryTokenForRetry: () => Promise.resolve(token),
      recordSuccess: () => undefined,
    };
    const email = EmailSes.configure({
      region: 'eu-west-1',
      ...FAKE_CREDENTIALS,
      endpoint: api.url(),
    })
      .native({ retryStrategy: strategy })
      .attach();
    await email.connect();
    const before = api.requests().length;
    api.next.push(errorOf(500, 'InternalFailure'));
    await assert.rejects(email.send(MESSAGE), EmailProviderError);
    assert.equal(api.requests().length, before + 1);
    // Without an endpoint in the options it is Amazon's, never one the transport policy did not see.
    const other = EmailSes.named('other')
      .configure({ ...FAKE_CREDENTIALS })
      .native({ region: 'eu-west-2', endpoint: 'http://127.0.0.1:9' })
      .attach();
    await other.connect();
    assert.equal(other.native.config.endpoint, undefined);
    // A region the options do not give stays, and is not called overridden.
    assert.equal(await other.native.config.region(), 'eu-west-2');
    testMatch.same(
      lines
        .filter((l) => l.message === 'an option of .native(...) is overridden by the options')
        .map((l) => l.fields?.['option']),
      ['retryStrategy', 'endpoint'],
    );
  });
});

describe('package', () => {
  test('[email-t192] the config', () => {
    assert.equal(EMAIL_SES_CONFIG, 'leyyo.email.ses.EmailSesConfig');
    assert.equal(typeof EmailSesConfig, 'function');
  });

  test('[email-t193] the credential fields of @leyyo/cloud-aws are read under EMAIL_SES_*, sealed', () => {
    vi.stubEnv('AWS_REGION', 'eu-west-1');
    vi.stubEnv('EMAIL_SES_PROFILE', 'mail');
    vi.stubEnv('EMAIL_SES_ROLE_ARN', 'arn:aws:iam::1:role/mail');
    vi.stubEnv('EMAIL_SES_CONFIGURATION_SET_NAME', 'rentals');
    try {
      const email = EmailSes.configure(EMAIL_SES_CONFIG).attach();
      config.load({ sources: [envSource()] });
      testMatch.like(email.$leyyo.options(), {
        region: 'eu-west-1',
        profile: 'mail',
        roleArn: 'arn:aws:iam::1:role/mail',
        configurationSetName: 'rentals',
      });
      const sealed = registry.get(Sealed);
      assert.equal(registry.has(EmailSesConfig, sealed, 'profile'), true);
      assert.equal(registry.has(EmailSesConfig, sealed, 'accessKeyId'), true);
    } finally {
      config.$testReset();
      vi.unstubAllEnvs();
    }
  });

  test('[email-t194] credential options that do not fit together fail at connect, before SES', async () => {
    const email = EmailSes.named('partial')
      .configure({ region: 'eu-west-1', accessKeyId: 'AKIDTEST' })
      .attach();
    const error = await testTool.rejectionOf(email.connect());
    assert.equal((error as { code?: string }).code, 'leyyo.cloud.aws.partial-credentials');
  });
});

describe('credentials that do not come', () => {
  test('[email-t342] credentials that fail, or outlast callTimeoutMs, leave the message unsent', async () => {
    const down = new ServiceUnavailableError({ provider: 'aws', op: 'credentials-timeout' });
    const answers = [() => Promise.reject(down), () => new Promise<never>(() => undefined)];
    for (const answer of answers) {
      vi.spyOn(awsCredentials, 'sdkProviderOf').mockReturnValue(answer);
      const email = EmailSes.configure({
        region: 'eu-west-1',
        endpoint: api.url(),
        from: 'noreply@velo.example',
        callTimeoutMs: 200,
      }).attach();
      const error = await testTool.rejectionOf(
        email.send({ to: 'ada@mail.example', subject: 'Hi', text: 'x' }),
      );
      assert.ok(error instanceof BaseError);
      testMatch.like(error.params, { recipients: { unsent: 1, unknown: 0 } });
      emails.$testReset();
    }
  });

  test('[email-t351] every send waits for the credentials itself: one that joined a read of another is unsent too, and none goes later', async () => {
    for (const isOwn of [false, true]) {
      const read = (): Promise<{ accessKeyId: string; secretAccessKey: string }> =>
        new Promise((resolve) => {
          setTimeout(() => {
            resolve({ accessKeyId: 'AKIDTEST', secretAccessKey: 'secret' });
          }, 700);
        });
      vi.spyOn(awsCredentials, 'sdkProviderOf').mockReturnValue(isOwn ? undefined : read);
      const setup = isOwn ? EmailSes.create().native({ credentials: read }) : EmailSes.create();
      const email = setup
        .configure({
          region: 'eu-west-1',
          endpoint: api.url(),
          from: 'noreply@velo.example',
          callTimeoutMs: 300,
        })
        .attach();
      await email.connect();
      const before = api.requests().length;
      const message = { to: 'ada@mail.example', subject: 'Hi', text: 'x' };
      const first = testTool.rejectionOf(email.send(message));
      await testTool.settle(150);
      const joined = testTool.rejectionOf(email.send(message));
      for (const error of [await first, await joined]) {
        assert.ok(error instanceof BaseError);
        testMatch.like(error.params, { recipients: { unsent: 1, unknown: 0 } });
      }
      await testTool.settle(500);
      assert.equal(api.requests().length, before);
      await email.send(message);
      assert.equal(api.requests().length, before + 1);
      emails.$testReset();
    }
  });
});
