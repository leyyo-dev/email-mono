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

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

# @leyyo/email

The base of the Leyyo platform's e-mail senders: SMTP and the HTTP APIs of e-mail providers
(`@leyyo/email-{driver}`). Every driver gets the same setup, lifecycle, pool, message checks,
call limit, health check, metrics and errors from here; it only delivers the message.

```ts
import { Injectable } from '@leyyo/core';
import { InjectEmail, type EmailBase } from '@leyyo/email';
import { EMAIL_SMTP_CONFIG, EmailSmtp } from '@leyyo/email-smtp';

EmailSmtp.configure(EMAIL_SMTP_CONFIG); // `main`, EMAIL_SMTP_*, opens at bootstrap

@Injectable()
class RentalMailer {
  @InjectEmail() accessor email!: EmailBase;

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

| Member                                          | What it does                                             |
| ----------------------------------------------- | -------------------------------------------------------- |
| `send(message)`                                 | checks the message, sends it, answers `EmailSent`        |
| `connect()`, `close()`                          | the lifecycle calls them (`EmailHost`)                   |
| `ping()`                                        | the health check, the driver's cheapest call             |
| `native`, `mapError(e, op?)`                    | the library's client; its errors turned into the classes |
| `emails.get(name?)`, `emails.get(Class, name?)` | the connection of a name, typed by its class             |

## Messages

`EmailMessage` has `from`, `to`, `cc`, `bcc`, `replyTo`, `subject`, `text`, `html`,
`attachments`, `headers` and `tags`. A recipient is a string (`ada@mail.example`,
`Ada Lovelace <ada@mail.example>`, `"Lovelace, Ada" <ada@mail.example>`) or an
`EmailAddress` (`{ address, name }`); `to`, `cc` and `bcc` take one or a list. An attachment's
`content` is bytes (`Uint8Array`) or text, sent as UTF-8; `contentId` names an inline image
(`<img src="cid:logo">`).

`send` checks the message before anything is sent and fails with `EmailInvalidError` (400),
`field` naming the part: at least one recipient in `to`, `cc` or `bcc`, a subject of one line,
a text or an HTML body, addresses that are addresses, names, headers and file names without a
line break, no header the message's own fields set (`From`, `To`, `Subject`, ...). `from` falls
back to the connection's own `from` (its options, `EMAIL_{DRIVER}_FROM`); a `from` of the options
that is no mailbox stops the connect (`leyyo.email.wrong-from`).

The driver gets a `WireEmail`: the sender resolved, every recipient a `WireAddress` (the address
with its domain in lower case, the name, and `formatted`, `"Name" <address>`), `recipients` (every
address of `to`, `cc` and `bcc`, once), every list present, text attachments turned into bytes.
`send` answers `EmailSent`: the provider's `messageId` and the `accepted` addresses.

## Options and limits

The options every driver shares: `from`, `connectTimeoutMs` (the driver's default) and
`callTimeoutMs`, how long one send or ping may take, `EMAIL_CALL_TIMEOUT_MS` (1 minute) by
default, `0` for no limit. At the end of it the driver's `AbortSignal` aborts and the send fails
with `EmailTimeoutError`; the provider may still deliver the message.

## Errors

`EmailInvalidError` (400: the message is wrong, found before sending), `EmailRejectedError` (422:
the provider refused this message), `EmailAuthenticationError` (500: refused credentials or
sender, a setup problem), `EmailQuotaError` (429: a rate or a quota of the provider),
`EmailTimeoutError` (504), `EmailUnavailableError` (503: the provider cannot be reached) and
`EmailProviderError` (502: anything else); the library's error is the cause.

## Writing a driver

A driver extends `EmailBase<N, O, C>` and implements `open()` (makes the client: a nodemailer
transport, an `HttpClient` of `@leyyo/http`), `disconnect(native)`, `deliver(native, wire,
signal)` and `errorClassOf(e)`; `pingServer(native, signal)` is optional (nothing by default, for
an API without a free call). For `errorClassOf` the base has `isNetworkCode(code)` (Node's socket
codes of a server that cannot be reached) and `classOfStatus(status)` (the class of an HTTP status:
401 and 403 authentication, 429 quota, 408 and 504 timeout, 502 and 503 unavailable, another 4xx
rejected, anything else provider), so an HTTP driver maps its provider's own error names first
and the status after. `mapError` gives the driver every error but the package's own classes and a
`DeveloperError`, the errors of `HttpClient` of `@leyyo/http` too; an error of the platform the
driver does not map comes out as it is.

## Hooks

`emails.hook(...)` attaches a hook (`docs/hooks.md` of leyyo/common-mono): an `EmailHook`
(`opened`, `closed`) or a `HookTransport` of `@leyyo/core`, whose `send` gets the channels
`email.opened` and `email.closed`. `.hook(...)` of a setup attaches one for that connection only,
`sourceHooks.hook(...)` of `@leyyo/core` one for every data source. A hook never fails `connect`
or `close`.

## Optional connections

Every connection is required: one that cannot open at bootstrap stops the start. A connection
the application can run without says so where it is defined:

```ts
EmailSmtp.named('alerts').configure(EMAIL_SMTP_CONFIG).optional();
```

When it cannot open, it is logged once as down and tried again in the background; its sends fail
at once with `EmailUnavailableError` until it is back. A send that fails with
`EmailUnavailableError` marks it down the same way; the other classes fail that send only.

## Health and metrics

`EmailHost` gives every connection a non-critical health check, `email-<name>` (`ping()`), in
`healthChecks` of `@leyyo/core`, and `emailMetrics` measures every send through `metricFactory`:
`email_sent_total{connection, outcome}` and `email_send_duration_seconds{connection, outcome}`;
`outcome` is `ok`, `invalid`, `rejected`, `quota`, `timeout`, `unavailable`, `authentication` or
`error`. Never an address, a subject or a tag.

## Testing without a provider

`@leyyo/email/testing` has `EmailMemory`, a connection that sends nothing and keeps what it was
asked to send, and `emailSuite`, the behaviour every driver must have:

```ts
import { EmailMemory } from '@leyyo/email/testing';

const email = EmailMemory.create().configure({ from: 'noreply@velo.example' }).attach();
await email.connect();
await new RentalMailer().ready({ id: 'R-1001', email: 'zofia.wojcik@mail.example', name: 'Zofia' });
email.last?.subject; // 'Your rental is ready'
email.sent; // every message, as drivers get it (WireEmail), with its messageId (memory-1, ...)
email.failNext(new EmailQuotaError({ connection: 'main', op: 'send' })); // the next send fails
email.clear();
```

It has no config: `.configure(...)` takes options only. `failOpen(error)` makes it fail to open
until it is given `undefined`. A driver runs `emailSuite(file, async () => ({ email, ... }))` with
its own connection; `recipients`, `failNext` (to fake the library's failures) and `deliveries`
are optional.
