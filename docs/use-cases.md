# Use cases

The reasons behind features, written down when they were decided, so the examples, the tutorials
and the getting-started guide (Phase 6 of `common-mono/docs/todo.md`) can tell the story behind
each API. One section per feature: the situation, what NestJS does, what Leyyo offers, what it
brings.

## E-mail providers as named connections (2026-11-21)

**Situation.** A rental service sends receipts through Postmark, marketing through SendGrid and
alerts to the operations team through the company's SMTP relay. Each SDK has its own client, its
own message shape and its own errors; none of them shows up in health checks or metrics, and
switching a provider means rewriting every call.

**In NestJS.** `@nestjs-modules/mailer` wraps nodemailer for SMTP (and providers that speak it);
the HTTP providers are used through their SDKs, each injected by hand with its own module.

**What Leyyo offers.** `@leyyo/email` and its drivers, set up and injected like every Leyyo data
source, with one message shape for all of them:

```ts
EmailPostmark.configure(EMAIL_POSTMARK_CONFIG); // `main`, EMAIL_POSTMARK_*
EmailSmtp.named('alerts').configure(EMAIL_SMTP_CONFIG).optional(); // EMAIL_SMTP_ALERTS_*

class ReceiptService {
  @InjectEmail() accessor email!: EmailBase;
}
```

**What it brings.**

- A provider changes in the setup, never in the code that sends.
- Every connection has a health check, `email_sent_total` and `email_send_duration_seconds`, hooks
  on open and close, config from the environment.
- Several providers side by side, each with its own name; an optional one (alerts) never stops
  the start.

## Messages checked before they leave (2026-11-21)

**Situation.** A form copies a user's name into the subject of a confirmation mail; a name with a
line break adds a `Bcc:` header. Another bug sends a message with no body, which one provider
refuses, another sends empty, and a third counts against the daily quota.

**In NestJS.** Each SDK checks what it checks; nodemailer encodes headers but leaves empty bodies
and missing recipients to the server.

**What Leyyo offers.** `send` checks every message the same way before any driver sees it, and
fails with `EmailInvalidError` (400) naming the field: a recipient, a subject of one line, a body,
addresses that are addresses, headers, names and file names without line breaks.

**What it brings.**

- No header injection through any driver.
- The same answer for the same mistake, whatever the provider; nothing invalid reaches it or its
  quota.
- Drivers get one checked shape (`WireEmail`) and stay small.

## Testing code that sends mail (2026-11-21)

**Situation.** A test of the rental flow must check that the customer got the receipt, without
an account at the provider, a network, or a mail catcher container.

**In NestJS.** The mailer service is mocked with `jest.fn()` in every test, or the tests run
against MailHog or Mailpit in Docker.

**What Leyyo offers.** `EmailMemory` of `@leyyo/email/testing`: attached in place of the real
connection, it keeps every message it was asked to send, checked and normalized like a driver
gets it, and can fail the next send with any error of the area.

```ts
const email = EmailMemory.create().configure({ from: 'noreply@velo.example' }).attach();
// ... run the rental flow
assert.equal(email.last?.to[0]?.address, 'zofia.wojcik@mail.example');
email.failNext(new EmailQuotaError({ connection: 'main', op: 'send' }));
```

**What it brings.**

- Tests check what was sent, not that a mock was called.
- The same checks as production: an invalid message fails in the test too.
- Every driver passes the same `emailSuite`, so the memory connection behaves like them.

## Switching the e-mail provider without touching the callers (2026-11-21)

**Situation.** A rental service sends its receipts through SendGrid. The contract ends, and the
receipts move to Postmark; a month later a region must send through the company's own SMTP relay
for a compliance audit. Every class that sends mail imports SendGrid's SDK, builds its message
shape (`personalizations`, `content`) and catches its errors.

**In NestJS.** Each provider is its own SDK and its own module: the move rewrites every call
site, its message objects and its error handling, and the tests that mocked the old SDK.

**What Leyyo offers.** The callers inject `EmailBase` and send one `EmailMessage`; the provider is
one line of the setup, its keys in the environment. Each driver maps the message to its
provider's JSON or MIME and the provider's errors to the same classes:

```ts
// Before
EmailSendgrid.configure(EMAIL_SENDGRID_CONFIG); // EMAIL_SENDGRID_API_KEY
// After: only this line and the environment change
EmailPostmark.configure(EMAIL_POSTMARK_CONFIG); // EMAIL_POSTMARK_SERVER_TOKEN

class ReceiptService {
  @InjectEmail() accessor email!: EmailBase;
  // email.send({ to, subject, html, attachments, tags }) stays as it is
}
```

**What it brings.**

- No call site, message object or `catch` changes: a quota is `EmailQuotaError`, a refused
  recipient `EmailRejectedError`, whatever the provider.
- The health check, the metrics (`email_sent_total{connection, outcome}`) and the dashboards stay
  the same; only the driver behind the connection changed.
- Every driver passes the same `emailSuite`, so the new provider behaves as the old one did
  before it is switched on; what a provider cannot carry (Postmark keeps one tag, SMTP none) is
  written in its README.

## Sending from the provider's EU region (2026-11-21)

**Situation.** A rental service in the EU keeps its customer data in the EU, so its Mailgun domain
and its SparkPost account were created in their EU regions. Those live only behind the EU address
of the API; the US address answers that the domain does not exist.

**In NestJS.** Each SDK has its own switch (a `url` for Mailgun's client, an `endpoint` for
SparkPost's), set by hand where the client is built.

**What Leyyo offers.** The same `baseUrl` option in every HTTP driver, from the environment, and
the address of each region exported by the package:

```ts
EmailMailgun.configure({ apiKey, domain: 'mg.velo.example', baseUrl: EMAIL_MAILGUN_EU_BASE_URL });
// or EMAIL_MAILGUN_BASE_URL=https://api.eu.mailgun.net with .configure(EMAIL_MAILGUN_CONFIG)
```

**What it brings.**

- The region is configuration, not code: one image for every environment.
- A domain asked of the wrong region fails as `EmailAuthenticationError` (a setup problem) at the
  first send, not as a refused message.
