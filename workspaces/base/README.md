<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
                                   ░██░██
                                      ░██
 ░███████ ░█████████████  ░██████  ░██░██
░██    ░██░██   ░██   ░██      ░██ ░██░██
░█████████░██   ░██   ░██ ░███████ ░██░██
░██       ░██   ░██   ░██░██   ░██ ░██░██
 ░███████ ░██   ░██   ░██ ░█████░██░██░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 stable

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: stable — follows semantic versioning from 1.0.

# @leyyo/email

The base of the Leyyo platform's e-mail senders: SMTP and the HTTP APIs of e-mail providers
(`@leyyo/email-{driver}`). Every driver gets the same setup, lifecycle, pool, message checks,
call limit, health check, metrics and errors from here; it only delivers the message.

```ts
import { Injectable } from '@leyyo/core';
import { InjectEmail, type EmailBase } from '@leyyo/email';
import { EMAIL_SMTP_CONFIG, EmailSmtp } from '@leyyo/email-smtp';

EmailSmtp.configure(EMAIL_SMTP_CONFIG); // `main`, EMAIL_SMTP_*, opens on its first send

@Injectable()
class RentalMailer {
  @InjectEmail()
  accessor email!: EmailBase;

  async ready(rental: { id: string; email: string; name: string }): Promise<void> {
    await this.email.send({
      to: { address: rental.email, name: rental.name },
      subject: 'Your rental is ready',
      text: `Rental ${rental.id} waits at the branch.`,
      html: `<p>Rental <b>${rental.id}</b> waits at the branch.</p>`,
      tags: ['rental'],
    });
  }
}
```

| Member                                          | What it does                                                                    |
| ----------------------------------------------- | ------------------------------------------------------------------------------- |
| `send(message)`                                 | checks the message, sends it, answers `EmailSent`                               |
| `connect()`, `close()`                          | the first send or the lifecycle opens it; the lifecycle closes it (`EmailHost`) |
| `ping()`                                        | the health check, the driver's cheapest call                                    |
| `native`, `mapError(e, op?)`                    | the library's client, once open; its errors turned into the classes             |
| `emails.get(name?)`, `emails.get(Class, name?)` | the connection of a name, typed by its class                                    |

## Messages

`EmailMessage` has `from`, `to`, `cc`, `bcc`, `replyTo`, `subject`, `text`, `html`, `template`,
`attachments`, `headers`, `tags` and `messageId`. A recipient is a string (`ada@mail.example`,
`Ada Lovelace <ada@mail.example>`, `"Lovelace, Ada" <ada@mail.example>`) or an
`EmailAddress` (`{ address, name }`); `to`, `cc` and `bcc` take one or a list. An attachment's
`content` is bytes (`Uint8Array`) or text, sent as UTF-8; `contentId` names an inline image
(`<img src="cid:logo">`).

**A text part for an HTML body.** A message that gives `html` and no `text` gets a text part
written from the HTML, as a mail with HTML only is read worse by spam filters (SpamAssassin's
`MIME_HTML_ONLY`) and shows as nothing in a text-only reader: blocks become paragraphs, `<br>` a
line break, an item of a list `- item`, a link `Help [https://velo.example/help]` (its text alone
when the text is the target), `<head>`, `<style>`, `<script>` and comments are dropped and
character references decoded (email-t358). `text: false` sends the HTML alone; a `text` given is
sent as it is. HTML without any text (an image alone) gets no text part.

`send` checks the message before anything is sent and fails with `EmailInvalidError` (400),
`field` naming the part: at least one recipient in `to`, `cc` or `bcc`, a subject of one line,
a text or an HTML body (or a template, below), addresses that are addresses, names, headers and file names without a
line break, no header the message's own fields set (`From`, `To`, `Subject`, ...). `from` falls
back to the connection's own `from` (its options, `EMAIL_{DRIVER}_FROM`); a `from` of the options
that is no mailbox stops the connect (`leyyo.email.wrong-from`).

A message carries its own content or a **template** stored at the provider:
`template: { id, data }` (`EmailTemplate`: the provider's id or name of the template, as a string,
and its variables). With a template, `text` and `html` are refused (`field: 'body'`) and `subject`
is optional (the template's own when missing); an empty id or `data` that is no object is refused
(`field: 'template'`). A driver whose provider has no stored templates refuses a template message
(`field: 'template'`), one whose provider takes the subject only from the template refuses a
`subject` next to it, and one whose provider numbers its templates refuses an id that is not a
number; each before the call (the README of each driver says which). `data` may hold personal
data: the package never logs it (email-t284).

**One `Message-ID` over the tries of a message.** A queue that sends a mail again after a failure
makes a new message on every try, and a receiver that took an earlier try (the answer was lost,
the call timed out after the server had it) gets it twice. Give the message its own
`messageId`, `<id@domain>`, derived from the id of the job that sends it, so every try carries
the same one and the receiver drops the copy:

```ts
await email.send({ ...message, messageId: `<${job.id}@mail.velo.example>` });
```

Or give the key alone: `idempotencyKey` makes the `Message-ID` from it and the domain of the
sender, `<key@domain>`, so the code names no domain of its own (email-t357). A key that is no
dot-atom of RFC 5322 (a space, a `/`, a letter outside ASCII) is written in base64url,
`<b64.…@domain>`; a blank key, or a key beside `messageId`, is refused with `field: 'message-id'`:

```ts
const job = ctx.get(QUEUE_JOB); // @leyyo/queue: the same id on every try
await email.send({ ...message, idempotencyKey: job.headers['event-id'] ?? job.id });
```

A malformed one (no brackets, a space, a line break, more than one `@`) is refused with
`field: 'message-id'`. Only drivers that write the message themselves set it: `smtp`, `gmail`,
`oracle` (and the memory connection of `@leyyo/email/testing`). The others send through APIs
that make their own `Message-ID`, and refuse a message with one (`field: 'message-id'`) before the
call, rather than sending it without (email-t290, email-t291). A driver says yes with
`override readonly canSetMessageId = true`. `canSetMessageId` is public, so an application that sends
over whatever driver is attached asks first (email-t366):

```ts
await email.send({ ...message, ...(email.canSetMessageId ? { idempotencyKey: job.id } : {}) });
```

```ts
await email.send({
  to: 'zofia.wojcik@mail.example',
  template: { id: 'rental-ready', data: { name: 'Zofia', rental: 'R-1001' } },
});
```

The driver gets a `WireEmail`: the sender resolved, every recipient a `WireAddress` (the address
with its domain in lower case, the name, and `formatted`, `"Name" <address>`), `recipients` (every
address of `to`, `cc` and `bcc`, once), every list present, text attachments turned into bytes;
a `WireContentEmail` (`subject`, `text`, `html`) or a `WireTemplateEmail` (`template`, its `data`
always present, the `subject` when given), told apart by `template === undefined` (email-t98, email-t99).
`send` answers `EmailSent`: the provider's `messageId` and the `accepted` addresses.

### After a failed send

An error of `send` once the message is checked says what became of the message in
`params.recipients`, the counts of its recipients, the same shape as `@leyyo/sms`
(`{ accepted, refused, unknown, unsent }`; a mail goes in one call, so all of them are in one, but
for `smtp`, whose server refuses recipients one by one). The
code that catches it and the log read it; an answer to a caller leaves it out (email-t330).

| Count     | The message                                                                                                                                  | Send again                   |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| `refused` | the provider refused it (`EmailRejectedError`)                                                                                               | fails again                  |
| `unsent`  | surely not sent: a login, a token or a limit refused, a connection refused or never made, the connection of the driver not open (email-t331) | yes                          |
| `unknown` | may have gone: a timeout, a connection that broke once made (`ECONNRESET`, ...), a 5xx                                                       | not blindly: it may go twice |

A `ETIMEDOUT` or an `ECONNRESET` is `unsent` too when Node.js says that the connection was never made: the
error of the `connect` call itself (of every address, when several were tried), or a TLS handshake the server closed
(email-t344, email-t345). A reset during the handshake looks like a later one and stays `unknown`.
Sends that fail with one error, such as the open they all waited for, each get an error of their own with
their own counts (email-t346).

`sendOutcome.isUncertain(e)` answers whether the message of a failed `send` may have gone (some
recipients are `unknown`).

`smtp` knows more: a mail whose end was never written, or that the server answered with an error, was
surely not sent; one stopped at the end of `callTimeoutMs` before that is `unsent`. A driver passes its token provider through `preparedToken(...)`, which keeps the `refuse` and the call's limit of newer `@leyyo/http` and `@leyyo/cloud-*` (email-t353), and marks the work before its message with `preparing(...)` (a token, a wait
for a connection) and an error it knows to be of an unsent mail with `unsent(e)`; `tellRecipients(...)` gives the recipients
whose outcome it knows apart from the others.

## Sending at a time, whatever the driver

A mail is sent when `send` is called. `@leyyo/email/delayed` sends it at a time instead,
through `@leyyo/delayed` (an optional peer): at its time a delayed job sends it through the
connection of its name, with whatever driver that connection has then.

```ts
import { delayedJobs } from '@leyyo/delayed';
import { emailSchedule } from '@leyyo/email/delayed'; // import it in every pod that runs delayed jobs
import { recordTies } from '@leyyo/delayed-entity'; // only for messages tied to records

const { id } = await emailSchedule.send(
  'main',
  { to: 'ada@velo.example', subject: 'Your rental ends tomorrow', text: '...' },
  {
    runAt: '2026-11-26T09:00:00+03:00', // or delayMs
    key: `rental-reminder:${rental.id}`,
    records: [recordTies.of(Rental, rental.id, { field: 'status', values: ['active'] })],
  },
);
await delayedJobs.cancel(id); // or reschedule(id, { delayMs })
```

- Attachments are kept with the job, bytes in base64: large files make large jobs.
- A message the connection refuses as wrong (4xx) parks the job at once; a mail that was surely not
  sent (a refused connection, a limit) is tried again. One that may have gone (`unknown` above) parks
  the job at once with `EmailUncertainSendError` (422); rescheduling the parked job sends it again
  (email-t332). A message with its own `messageId` is tried again also then, since every try carries
  the same one (email-t333): give it one when twice is better than never. A pod that dies right after
  the send sends it again (email-t285).

**Behaviour change (2026-12-25):** a scheduled mail without a `messageId` whose send timed out, broke
off or got a 5xx (a 503 included) is parked; it used to be tried again and could arrive twice.

- With `records` the message is not sent once its records are gone, in the trash or moved on
  (`@leyyo/delayed-entity`, loaded only then).

## Notifications of the records by mail

`@leyyo/email/notification` sends the notifications of `@leyyo/entity` (an optional peer, entity-23)
by mail: `EmailNotificationChannel` is a `NotificationChannel` that the application adds to
`notifier`. The notification renders what the mail says, for the channel's name (`mail`).

```ts
import { EntityNotification, notifier, type NotificationContent } from '@leyyo/entity';
import { EmailNotificationChannel } from '@leyyo/email/notification';

class OrderShipped extends EntityNotification {
  readonly name = 'velo.shop.OrderShipped';
  override readonly channels = ['inbox', 'mail'];
  constructor(private readonly _order: Order) {
    super();
  }
  override render(channel: string, recipient: NotificationRecipient): NotificationContent {
    return channel === 'mail'
      ? { subject: `Order ${this._order.id} shipped`, text: '...', html: '<p>...</p>' }
      : this.toData();
  }
  toData(): NotificationContent {
    return { orderId: this._order.id };
  }
}

notifier.use(
  new EmailNotificationChannel({
    connection: 'main', // the connection of `emails` it sends through; `main` by default
    addressOf: (d) => users.findEmail(d.recipient.id), // when the recipient gave no `addresses.mail`
  }),
);
// in a hook: ctx.notify({ id: customer.id, addresses: { mail: customer.email } }, new OrderShipped(order))
```

| Option            | Default          | What it does                                                                                   |
| ----------------- | ---------------- | ---------------------------------------------------------------------------------------------- |
| `name`            | `mail`           | the channel's name, which notifications and recipients choose it by                            |
| `connection`      | `main`           | the connection of `emails` it sends through                                                    |
| `from`            | the connection's | the sender                                                                                     |
| `addressOf`       | none             | finds the address of a delivery whose recipient gave none                                      |
| `messageIdDomain` | none             | `Message-ID` `<delivery id@domain>`, the same on every try; only drivers that take `messageId` |

- The content's `subject`, `text`, `html`, `template` (`{ id, data }`) and `tags` make the message;
  other fields are left out. Content without a subject or body is refused by the connection
  (`EmailInvalidError`), and so is any message it refuses: the delivery stays in the outbox, tried
  again (email-t311).
- A delivery without an address, given or found, is skipped and logged as a warning (email-t309).

A mail that may have gone (`unknown` in `params.recipients`) is not sent again: the channel says so
(`isUncertain`) and the notifier ends the delivery. With `messageIdDomain` it is sent again, under
the same `Message-ID` (email-t334).

## When a connection opens

A connection opens on its first `send` (or `ping`), not at start: the driver loads its library
and makes its client only then, so an application whose connection never sends never loads the
library, and a wrong secret or an unreachable provider shows on that first send (email-t249, email-t250). Concurrent first
sends share one open; a message that `send` refuses (`EmailInvalidError`) never opens it (email-t249).

The start still reads and checks the config of every connection, opened or not: a config that does
not load, a reference to another driver's config (`leyyo.core.config.wrong-config`) or a `from` that
is no mailbox (`leyyo.email.wrong-from`) stops it. The checks a driver makes when it opens (an
account id, a tenant, a region, its credentials) run on that first send.

A connection may be attached later than that: inside a bootstrap or a ready hook of the application
(a driver chosen by the config, loaded with `await import(...)`), or while the application runs.
`EmailHost` takes it in as it is attached, nothing to declare: its first send opens it, it has its
health check and closes at shutdown. During the start its config is checked and an eager one opened
before the application runs, so a wrong key or an unreachable server still stops the start (the
`ready` or `verify` hook `EmailHost.connectLate`); while the application runs such a failure is
logged as an error and the send fails (email-t313 … email-t315). `@OnBootstrap({ before: [EmailHost]
})` is not needed for it (it works too).

A config reference the driver cannot read is a developer error with core's keys, the same in every
area: `leyyo.core.config.no-config` when the setup is built (`.attach()`, or the start for a setup
that is not attached) and the driver has no config, so it takes options only, or its config is not a
`@Config` class (for a name other than `main`); `leyyo.core.config.wrong-config` when the options
are read at start and the reference names another driver's config. Both carry `area` (`email`) and
`name` (the connection) in their params; `wrong-config` adds `expected` and `actual`, the two config
classes.

`EmailMemory` of `@leyyo/email/testing` opens at start by default: it loads nothing and opens
nothing real, so a test reads its `native` right after the start. `.configure({ eager: false })`
leaves it for its first send, and `EMAIL_EAGER=false` still wins over both. A driver sets this in
`static defaultEager` (`false` on `EmailBase`, `true` on `EmailMemory`); a connection's own
`eager` wins over it.

`native` throws a `DeveloperError` while the connection is not open: await `connect()` first, or
read it after a send. To open a connection at start, so a wrong key fails the deploy instead of
the first send:

```ts
EmailSmtp.configure(EMAIL_SMTP_CONFIG); // with EMAIL_SMTP_EAGER=true, or EMAIL_EAGER=true
EmailSmtp.named('alerts').configure({
  host: 'smtp.velo.example',
  from: 'alerts@velo.example',
  eager: true,
});
```

| Key                    | Default                            | What it does                                                                                      |
| ---------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------- |
| `eager` (option)       | `false` (`true` for `EmailMemory`) | this connection opens at start                                                                    |
| `EMAIL_{DRIVER}_EAGER` | unset                              | the same, from the config of a connection (`EMAIL_SMTP_EAGER`)                                    |
| `EMAIL_EAGER`          | unset                              | every e-mail connection opens at start (`true`) or on its first send (`false`); it wins over both |

`EMAIL_EAGER` is read by `EmailConfig` (FQN `EMAIL_CONFIG`, `leyyo.email.EmailConfig`).

### Connection scope

`connectionScope` of the options (`EmailOptions`, an `EmailConnectionScope`: `process`, `request`)
says how long the client lives: `process` (the default) opens it once (at bootstrap when a
connection is eager, else on its first send) and shares it with every send until shutdown, so
`native` is one object for the process. `request` is for runtimes that forbid reusing a socket
across requests (Cloudflare Workers): one client per request, so `native` belongs to the request
that reads it and is never kept in a field or across requests. `request` is only reserved today:
every driver refuses it (below). `connection.connectionScope` tells
the scope, once the config is loaded for a connection that reads its config.

- It is given in code only (`.configure({ connectionScope })`): no driver config reads it, since it
  follows the runtime, not the deployment.
- Every driver runs `process` only today, `EmailMemory` included. `request` on one is the developer
  error `leyyo.email.unsupported-scope`, never ignored: at `.attach()` for options in code, or at
  start when a driver turns the values of its config into options that ask for it (email-t256). A driver that
  runs per request adds `request` to its `connectionScopes`.
- A `request` connection never opens at start: `eager: true` with it is the developer error
  `leyyo.email.eager-request` at `.attach()`, `EMAIL_EAGER=true` the same at start, and a driver's
  `defaultEager` is ignored (email-t257).

**Behaviour change (2026-12-24):** a shared first open that runs into `CONNECTIONS_OPEN_TIMEOUT_MS` of
`@leyyo/core` ends at once, so the next send opens again; it used to wait for the hung open. A client
that still opens later is closed (email-t319).

## Options and limits

The options every driver shares: `from`, `eager` (above), `connectTimeoutMs` (the driver's default) and
`callTimeoutMs`, how long one send or ping may take, `EMAIL_CALL_TIMEOUT_MS` (1 minute) by
default, `0` for no limit. At the end of it the driver's `AbortSignal` aborts and the send fails
with `EmailTimeoutError`; the provider may still deliver the message.

## Transport policy

Since 2026-12-02 (common-1660) every driver reports the addresses it calls to the transport policy
of `@leyyo/core` (`transportOf(options)` of the base), at attach for options given in code and when
the config is read (at start) for a config section: an address that leaves the machine without
verified TLS (`http://` off loopback) is refused (`leyyo.core.transport.refused`) unless the
connection has `insecure: { reason }` (`EMAIL_<DRIVER>_INSECURE_REASON`, the option every
driver shares) or its host is in the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`).
The reason is required in `staging` and `production`; every exception is warned about once and
listed in the health output (`transport-exceptions`). The providers' own addresses are `https`, and
loopback (a fake on this machine) needs nothing. A driver on `HttpClient` of `@leyyo/http` spreads
`insecureOption()` into the client's options, since the client checks its `baseUrl` again.

## Errors

`EmailInvalidError` (400: the message is wrong, found before sending), `EmailRejectedError` (422:
the provider refused this message), `EmailAuthenticationError` (500: refused credentials or
sender, a setup problem), `EmailQuotaError` (429: a rate or a quota of the provider),
`EmailTimeoutError` (504), `EmailUnavailableError` (503: the provider cannot be reached) and
`EmailProviderError` (502: anything else); the library's error is the cause. Every mapped error
carries the connection's name (`connection`, `main` by default), its driver (`driver`: `ses`,
`smtp`) and the operation (`op`); when the
provider gives a code, it is the `reason` and the end of the message (`MessageRejected` of SES,
`406` of Postmark, the reply code and enhanced status `550 5.1.1` of an SMTP server), never the
provider's text or an address. So a list of failed work that keeps the message of an error says why
a mail was refused: the `lastError` of a parked `EmailSendJob` (email-t364). The failed list of a
queue (`listFailed` of `@leyyo/queue`) keeps the name of the class only.

## Writing a driver

A driver extends `EmailBase<N, O, C>` and implements `open()` (makes the client: a nodemailer
transport, an `HttpClient` of `@leyyo/http`), `disconnect(native)`, `deliver(native, wire,
signal)` and `errorClassOf(e)`; `errorReasonOf(e)` (the provider's code, the `reason`) and `pingServer(native, signal)` is optional (nothing by default, for
an API without a free call). For `errorClassOf` the base has `isNetworkCode(code)` (Node's socket
codes of a server that cannot be reached) and `classOfStatus(status)` (the class of an HTTP status:
401 and 403 authentication, 429 quota, 408 and 504 timeout, 502 and 503 unavailable, another 4xx
rejected, anything else provider), so an HTTP driver maps its provider's own error names first
and the status after. `mapError` gives the driver every error but the package's own classes and a
`DeveloperError`, the errors of `HttpClient` of `@leyyo/http` too; an error of the platform the
driver does not map comes out as it is. A driver whose provider has no stored templates calls
`refuseTemplate(wire)` first in `deliver` (after it, `wire` has its own content); one whose
provider numbers its templates takes the id through `numericTemplateId(template)`; both refuse
with `EmailInvalidError` (`field: 'template'`).

## Hooks

`emails.hook(...)` attaches a hook (`docs/hooks.md` of leyyo/common-mono): an `EmailHook`
(`opened`, `closed`) or a `HookTransport` of `@leyyo/core`, whose `send` gets the channels
`email.opened` and `email.closed`. `.hook(...)` of a setup attaches one for that connection only,
`sourceHooks.hook(...)` of `@leyyo/core` one for every data source. A hook never fails `connect`
or `close` (test-t32 of the contract suite).

## Optional connections

Every connection is required: an eager one that cannot open at start stops the start, and one
that opens on its first send fails that send with the error of its open (the next send tries
again). A connection the application can run without says so where it is defined:

```ts
EmailSmtp.named('alerts').configure(EMAIL_SMTP_CONFIG).optional();
```

When it cannot open (at start or on its first send), it is logged once as down and tried again in the background; its sends fail
at once with `EmailUnavailableError` until it is back. A send that fails with
`EmailUnavailableError` marks it down the same way; the other classes fail that send only.

## Health and metrics

`EmailHost` gives every connection a non-critical health check, `email-<name>` (`ping()`), in
`healthChecks` of `@leyyo/core`; while an optional connection was never opened the check does not
run and answers `UP` with `{ connection: 'idle' }`, so readiness does not wait for a first send; a
required one (the default) is opened by its check, so a server that is down reads `DOWN` before the
first send (email-t286). `emailMetrics` measures every send through `metricFactory`:
`email_sent_total{connection, outcome}` and `email_send_duration_seconds{connection, outcome}`;
`outcome` is `ok`, `invalid`, `rejected`, `quota`, `timeout`, `unavailable`, `authentication` or
`error`. Never an address, a subject or a tag.

## Testing without a provider

`@leyyo/email/testing` has `EmailMemory`, a connection that sends nothing and keeps what it was
asked to send, and `emailSuite` (of `@leyyo/email-testing`), the behaviour every driver must have:

```ts
import { EmailMemory } from '@leyyo/email/testing';

const email = EmailMemory.create().configure({ from: 'noreply@velo.example' }).attach();
// open at start (EmailHost); without the lifecycle the first send opens it
await new RentalMailer().ready({ id: 'R-1001', email: 'zofia.wojcik@mail.example', name: 'Zofia' });
email.last?.subject; // 'Your rental is ready'
email.sent; // every message, as drivers get it (WireEmail), with its messageId (memory-1, ...)
email.failNext(new EmailQuotaError({ connection: 'main', op: 'send' })); // the next send fails
email.clear();
```

It has no config: `.configure(...)` takes options only. `failOpen(error)` makes it fail to open
until it is given `undefined`; `$testDrop(error)` (only for tests) makes the pings and sends of the
open connection fail, as a provider cut off after it opened, until it is given `undefined`. A driver runs `emailSuite(file, async () => ({ email, ... }))` with
its own connection; `recipients`, `failNext` (to fake the library's failures) and `deliveries`
are optional. `refuses` lists the fields its provider cannot take (`'template'` among them), which
the suite checks are refused before the call; `templateId` is the id its template message uses
(`welcome` by default, a number for a provider that numbers its templates) and `templateSubject`
gives that message a subject, for a provider that needs one next to a template.
