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

**In NestJS.** `@nestjs/mail` sends through one `Mailer` with one message shape: it has an SMTP
client of its own and HTTP transports for Resend, Postmark, SendGrid and Amazon SES; another
provider is a `MailTransport` class of the team's. `MailModule.forRoot` takes one `transport`, so
it has no named connections: a service that sends through three providers at once builds the
second and the third itself.

**What Leyyo offers.** `@leyyo/email` and its drivers, set up and injected like every Leyyo data
source, with one message shape for all of them:

```ts
EmailPostmark.configure(EMAIL_POSTMARK_CONFIG); // `main`, EMAIL_POSTMARK_*
EmailSmtp.named('alerts').configure(EMAIL_SMTP_CONFIG).optional(); // EMAIL_SMTP_ALERTS_*

class ReceiptService {
  @InjectEmail()
  accessor email!: EmailBase;
}
```

**What it brings.**

- A provider changes in the setup, never in the code that sends.
- Every connection has a health check, `email_sent_total` and `email_send_duration_seconds`, hooks
  on open and close, config from the environment.
- Several providers side by side, each with its own name; an optional one (alerts) never stops
  the start.

**email-u9** email-t82, email-t83, email-t90, email-t86

**email-e229** email-t84, email-t85

**email-d230** email-t80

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

**email-u10** email-t100, email-t95, email-t96

**email-e231** email-t97, email-t98, email-t101, email-t167, email-t188

**email-d232** email-t102

## Testing code that sends mail (2026-11-21)

**Situation.** A test of the rental flow must check that the customer got the receipt, without
an account at the provider, a network, or a mail catcher container.

**In NestJS.** `InMemoryMailTransport` of `@nestjs/mail` replaces the transport in a test
(`overrideProvider(MailTransport)`): it keeps every mail, has `assertSent` and `assertNotSent`,
and `failNext(error)` fails the next send.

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

**email-u11** email-t87, email-t88

**email-d233** email-t89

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
  @InjectEmail()
  accessor email!: EmailBase;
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

**email-u12** email-t74, email-t180, email-t184, email-t159, email-t163, email-t195

**email-e234** email-t75, email-t161, email-t196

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

**email-u13** email-t137, email-t135, email-t208

## Templates stored at the provider (2026-11-21)

**Situation.** The marketing team edits the receipt and the welcome mail in the provider's
template editor; the service only names the template and passes the customer's name and the
amount. Every provider calls it differently (`template_id`, `TemplateAlias`, `t:variables`), some
number their templates, and a few have no stored templates at all.

**In NestJS.** Each SDK takes its own template fields; moving providers rewrites them, and a
message with both a template and a body is sent as the provider happens to treat it.

**What Leyyo offers.** One optional `template: { id, data }` on `EmailMessage`, mapped by every
driver that has stored templates and refused before the call by the ones that have none:

```ts
await email.send({ to, template: { id: 'receipt', data: { name: 'Zofia', total: '42.00' } } });
```

**What it brings.**

- The template id and its data move between providers with the setup, not the code.
- A template with a body, an empty id, or a text id for a provider that numbers its templates
  fails with `EmailInvalidError` (`field: 'template'` or `'body'`) before anything is sent.

**email-u14** email-t99, email-t183, email-t162, email-t189, email-t168

**email-e235** email-t107, email-t43, email-t147, email-t205

**email-d236** email-t103

## A provider that hangs (2026-11-21)

**Situation.** The SMTP relay accepts the connection and then never answers the message; the
request that sends the receipt hangs until the load balancer cuts it, and the customer pays twice
because the page never answered.

**In NestJS.** The transports of `@nestjs/mail` have time limits by default: 30 s per request on
the HTTP providers; on SMTP 30 s to connect, a minute per command and 5 minutes for the data. A
send takes the caller's `AbortSignal`. It also retries by default (3 attempts), which Leyyo's
base leaves to the caller.

**What Leyyo offers.** `callTimeoutMs` (a minute by default, `0` turns it off) on every
connection: the base fails the send with `EmailTimeoutError` (504) and aborts the driver's
request through its `AbortSignal`. The base never retries: a send that timed out may have been
delivered, so sending again is the caller's choice (a queue).

**What it brings.**

- A hanging provider costs at most the limit, the same for every driver.
- No duplicate mail from a retry the caller did not ask for.

**email-u15** email-t77, email-t78, email-t200

**email-e237** email-t79, email-t29

## A wrong key found at the start, not at the first receipt (2026-11-21)

**Situation.** A deploy carries a revoked Postmark token, or a SendGrid key without the
`mail.send` scope. Nothing fails until the first customer pays, and then every receipt fails.

**In NestJS.** The SDK client is built without a call; the first send finds the problem.

**What Leyyo offers.** A driver checks its key at connect when every key that can send may read
something (Postmark's server, SendGrid's scopes, Brevo's account, an SMTP login). A connection
opens on its first send unless it is eager, so the deploy that wants the key checked at start opens
its connections there (`eager: true`, `EMAIL_{DRIVER}_EAGER=true` or `EMAIL_EAGER=true`); a refused
key then stops the start with `EmailAuthenticationError`. Gmail without a `from` checks the key
with a token of the service account itself; the mailbox's delegation waits for the first send. A setup that cannot work (no endpoint, a
tenant that is no id, a region that does not exist, an account id that could leave the URL path)
is a `DeveloperError` before any call.

**What it brings.**

- With eager connections, a bad key fails the deploy's readiness, not a customer's payment.
- An unreachable provider stops the connect as `EmailUnavailableError`; an optional connection
  starts down and recovers.

**email-u16** email-t160, email-t181, email-t105, email-t197, email-t198, email-t255

**email-e238** email-t164, email-t201

**email-d239** email-t31, email-t36, email-t60, email-t115, email-t176, email-t127

## Recipients the provider refuses (2026-11-21)

**Situation.** A receipt goes to the customer and the accountant; the accountant's address
bounced last month and sits on the provider's suppression list. The provider takes the message
and quietly drops one recipient.

**In NestJS.** Each SDK reports it in its own field, or not at all; the caller usually checks only
that no exception came.

**What Leyyo offers.** `send` answers the provider's id and `accepted`, the addresses the provider
took. A recipient the provider refuses, bounced or suppressed, is left out of `accepted`; a message
no recipient accepted fails with `EmailRejectedError` (422).

**What it brings.**

- The caller sees who will get the mail, whatever the provider.
- One refused recipient among several never fails the whole send.

**email-u17** email-t199, email-t112, email-t153

**email-e240** email-t204

## What a provider cannot carry is refused before the call (2026-11-21)

**Situation.** A service moves to a cloud's e-mail API that takes no `cc`, two `bcc` at most, or
only a short list of headers. The provider refuses the whole message, or worse, drops the parts it
does not know and sends the rest.

**In NestJS.** The SDK sends what it is given; the provider's answer, or the missing copy,
tells the developer later.

**What Leyyo offers.** Each driver refuses what its API cannot take (too many recipients, too many
bytes of files, a header outside the provider's list, a reply-to Postbox has no field for) with
`EmailInvalidError` naming the field, before the call. The README of each driver lists them.

**What it brings.**

- Nothing is lost silently: a message is sent whole or not at all.
- The limit shows in the test of the caller, not in production.

**email-u18** email-t41, email-t212, email-t113, email-t26, email-t55

**email-e241** email-t223, email-t174

## Company mailboxes on Microsoft 365 and Google Workspace (2026-11-21)

**Situation.** A company wants its notifications to come from `noreply@` of its own Microsoft 365
or Google Workspace domain, with the SPF, DKIM and DMARC it already has, not from a bulk sender.
Both need a token: Entra ID for Microsoft Graph, a service account with domain-wide delegation for
Gmail, one token per sending mailbox.

**In NestJS.** The Graph or Gmail SDK, plus MSAL or `google-auth-library`, and token caching
written by hand.

**What Leyyo offers.** `@leyyo/email-azure` sends through Graph and `@leyyo/email-gmail` through
the Gmail API; their tokens come from `@leyyo/cloud-azure` and `@leyyo/cloud-gcp` (a secret, a
certificate, a managed or workload identity, a key JSON), taken at connect. The sender is the
mailbox of the message's `from`, so one app serves every mailbox its access policy allows.

**What it brings.**

- No token code in the service; a refused credential stops the connect as
  `EmailAuthenticationError`.
- Gmail keeps one token per mailbox; another sender gets its own.

**email-u19** email-t53, email-t54, email-t120, email-t121

**email-e242** email-t123, email-t125, email-t58, email-t64

## Cloud APIs that sign every request, without the vendor's SDK (2026-11-22)

**Situation.** Tencent Cloud, Alibaba Cloud and Azure Communication Services sign each request in
its `Authorization` header with their own HMAC schemes. Their SDKs bring their own HTTP stacks,
retries and error shapes, and none of the platform's timeouts, logs or mocks.

**In NestJS.** The vendor SDK of each, with its retries on by default.

**What Leyyo offers.** The drivers send through `HttpClient` with a signer of
`@leyyo/http-signers` (TC3, ACS3, Azure's HMAC); the tests hold a fixed signature that equals the
one of each vendor's official SDK. ACS can sign with its access key or take an Entra ID token.

**What it brings.**

- One HTTP stack, one timeout and one error mapping for every driver.
- No retries the caller did not ask for, so no duplicate mail.

**email-u20** email-t211, email-t220, email-t40, email-t50, email-t24, email-t25, email-t35

**email-e243** email-t44, email-t27

**email-d244** email-t37

## Amazon SES and Yandex Postbox with the AWS credential chain (2026-11-21)

**Situation.** A service on EKS sends through SES with the role of its Kubernetes service account;
locally the developer uses a profile. Yandex Cloud Postbox speaks the same API with a static key.

**In NestJS.** `@aws-sdk/client-sesv2` set up by hand, its retries on by default.

**What Leyyo offers.** `@leyyo/email-ses` takes its region and credential fields from
`@leyyo/cloud-aws` (keys, a profile, a role, a web identity token file) under `EMAIL_SES_*`, with
one attempt per send. `@leyyo/email-yandex` extends it with Postbox's address and region and
requires the static key.

**What it brings.**

- The same credential options as every other AWS data source; options that do not fit together
  fail at connect, before SES.
- Postbox needs no driver of its own beyond what it refuses.

**email-u21** email-t187, email-t193, email-t222, email-t226

**email-d245** email-t194, email-t228

## A mail library loaded only when the service sends (2026-11-27)

**Situation.** A service has an alerts connection on SMTP and a receipts connection on Amazon SES,
but most of its pods (workers, jobs, the admin API) never send a mail. Each pod still loads
nodemailer and the AWS SDK at start and opens both connections, and a pod whose SES role is wrong
fails to start although it never sends.

**In NestJS.** The mailer module and the SDK clients are built when the module is imported, at
start; making them lazy means a provider factory written by hand for each.

**What Leyyo offers.** A connection opens on its first `send` (or `ping`), and its driver loads its
library or SDK only then; concurrent first sends share one open. The start still reads the config
and checks the sender of every connection, so a wrong setup never waits for a send. The health
check answers `UP` with `{ connection: 'idle' }` until the first open. `eager: true`,
`EMAIL_{DRIVER}_EAGER` or `EMAIL_EAGER` (for every connection, it wins) opens a connection at
start instead. An application that uses nodemailer itself imports it from
`@leyyo/email-smtp/sdk`.

**What it brings.**

- Pods that never send load no mail library and make no connection.
- A config mistake still stops the start; only the provider's answer waits for the first send.
- A connection attached later than the start of `EmailHost` (inside a bootstrap or a ready hook of
  the application, or while it runs) joins the same way, nothing to declare: its config is checked,
  its first send opens it, an eager one opens at once, and it closes at shutdown (2026-12-23).
- Operations open every connection at start with one key, without a code change.
- The memory connection of the tests (`EmailMemory`) opens at start, as it loads nothing: a test
  reads its `native` right after the start. `eager: false` or `EMAIL_EAGER=false` leaves it for
  its first send, to test the lazy path.

**email-u253** email-t249, email-t250, email-t251, email-t252, email-t202, email-t254, email-t313, email-t314, email-t315

**email-d258** email-t256 — `connectionScope: 'request'` on a driver that runs `process` only:
refused at attach, or at start when the options come from a config, never ignored.

**email-e259** email-t257 — A driver that lists `request` in its `connectionScopes` runs per
request, and a connection of that scope still opens on its first send, also on a driver that is
eager by default.

**email-d260** email-t257 — `eager` with `connectionScope: 'request'`: refused
(`leyyo.email.eager-request`), the option at attach, or `EMAIL_EAGER=true` at start; never
ignored.

## Notifications of the records sent by mail (2026-12-18)

**Situation.** An order is shipped and the customer should hear of it in the app and by mail. The
record hook of the order sends an `OrderShipped` notification of `@leyyo/entity` through the
outbox, so it goes only when the write commits; something has to turn each delivery for the mail
channel into a mail, through the provider the service already sends with.

**In NestJS.** Notifications are a module of their own or a third-party library with its own
mailer; the service wires its mail provider into it by hand, and a mail lost between the commit
and the send is not seen.

**What Leyyo offers.** `EmailNotificationChannel` of `@leyyo/email/notification` is the `mail`
channel of `notifier`: `notifier.use(new EmailNotificationChannel())`. The notification renders
the mail itself (`render('mail', recipient)` answers `subject` and `text` or `html`, or a
`template`), and the channel sends it through a connection of `emails` (`main` by default), to the
recipient's `addresses.mail` or the address `addressOf` looks up. `@leyyo/entity` is an optional
peer: services that send no notifications never load it.

**What it brings.**

- One place to write a notification: its class says what the mail says; the provider is the
  service's connection, switched by its config.
- A mail the provider refuses leaves the delivery in the outbox, tried again; `messageIdDomain`
  gives every try the same `Message-ID` on drivers that take one, so the receiver drops a copy.
- A recipient without a mail address is skipped and logged, never tried again for nothing.

**email-u312** email-t308, email-t309, email-t310, email-t311
