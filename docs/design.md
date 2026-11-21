# Design

E-mail senders of the Leyyo platform: SMTP servers and the HTTP APIs of e-mail providers, in the
same shape as the other leyyo data-source repos (`dsr`): a named connection set up with
`.configure(...)`, opened and closed by the lifecycle, in a pool and in DI, with a health check,
metrics and mapped errors. Decided 2026-11-21.

## Packages

| Folder                | Package                 | Class           | Library               | State |
| --------------------- | ----------------------- | --------------- | --------------------- | ----- |
| `workspaces/base`     | `@leyyo/email`          | `EmailBase`     | none                  | built |
| `workspaces/smtp`     | `@leyyo/email-smtp`     | `EmailSmtp`     | `nodemailer`          | built |
| `workspaces/resend`   | `@leyyo/email-resend`   | `EmailResend`   | `HttpClient` (no SDK) | built |
| `workspaces/sendgrid` | `@leyyo/email-sendgrid` | `EmailSendgrid` | `HttpClient` (no SDK) | built |
| `workspaces/postmark` | `@leyyo/email-postmark` | `EmailPostmark` | `HttpClient` (no SDK) | built |
| `workspaces/mailgun`  | `@leyyo/email-mailgun`  | `EmailMailgun`  | `HttpClient` (no SDK) | next  |
| `workspaces/brevo`    | `@leyyo/email-brevo`    | `EmailBrevo`    | `HttpClient` (no SDK) | next  |

## The base

- `EmailBase<N, O, C>` has one operation, `send(message)`, besides `connect`, `close` and `ping`:
  unlike the legacy systems, every e-mail provider does the same thing, so the operation lives in
  the base and a driver only delivers.
- `send` checks the message and builds a `WireEmail` before the driver sees it: the sender
  resolved (the message's, or the connection's `from`), every recipient a `WireAddress` (the
  address with its domain in lower case, its name, and the `"Name" <address>` form a header
  writes), `recipients` for the envelope, every list present, text attachments as UTF-8 bytes.
  Every driver gets the same input, and an invalid message (`EmailInvalidError`, 400, with the
  `field`) never reaches a provider, never counts against its quota and never changes the state
  of the connection. Header injection is closed there: no line break in a subject, a name, a
  header or a file name, and no header the message's own fields set.
- The local part of an address keeps its case (RFC 5321 lets it matter); only the domain is
  lower case. Quoted local parts and address literals are refused: no provider takes them.
- Names stay in UTF-8 in `formatted`; a driver that writes headers itself (SMTP through
  nodemailer) has them encoded by its library, the HTTP APIs take the name as a JSON field.
- The driver implements `open`, `disconnect`, `deliver(native, wire, signal)`, `errorClassOf` and
  optionally `pingServer(native, signal)`. `deliver` and `pingServer` get the native client and an
  `AbortSignal` that aborts at the end of `callTimeoutMs` (1 minute by default, `0` off): the base
  fails the call with `EmailTimeoutError` then, whatever the driver does after, and the driver
  passes the signal on so its request stops too.
- The options every driver shares: `from`, `connectTimeoutMs` (enforced by the driver's library),
  `callTimeoutMs`. There is no config class in the base; each driver has its own
  (`EMAIL_{DRIVER}_*`, `dsr.3.3`) with these fields.
- Errors, one class each: `EmailUnavailableError` (503, the only one that marks an optional
  connection down), `EmailAuthenticationError` (500, a setup problem), `EmailQuotaError` (429),
  `EmailTimeoutError` (504), `EmailRejectedError` (422, the provider refused this message),
  `EmailInvalidError` (400, found before sending) and `EmailProviderError` (502, anything else).
  `classOfStatus(status)` gives HTTP drivers one mapping of statuses; a 4xx other than the known
  ones is a rejection, since the base already checked the message.
- Metrics: `email_sent_total{connection, outcome}` and
  `email_send_duration_seconds{connection, outcome}`, the outcome by the error class. Connect and
  ping are not counted; their state is in the health check.
- `EmailMemory` (`prv.6.8`) keeps every message it was asked to send as the driver would get it,
  answers `memory-<n>`, and can fail the next send or every open; `emailSuite` under `/testing`
  is the behaviour every driver must pass.

## Decisions

1. **E-mail is a data-source area** (2026-11-21, `prv.6.1`): named connections (`main`, `alerts`,
   `marketing`), several providers side by side, not one provider of the application.
2. **SMTP through nodemailer**: the standard SMTP client of Node.js (pooling, TLS, DKIM, the
   encoding of headers and attachments); `@leyyo/email-smtp` installs it and re-exports it.
3. **HTTP providers without their SDKs**: Resend, SendGrid, Postmark, Mailgun and Brevo are called
   through `HttpClient` of `@leyyo/http`, like `@leyyo/columnar-druid`. Their APIs are one or two
   JSON calls; the SDKs would bring their own HTTP stacks, retries and error shapes, and none of
   the platform's limits, logs or mocks. The base's `classOfStatus` and the `AbortSignal` of
   `deliver` make such a driver a mapping of `WireEmail` to the provider's JSON.
4. **First providers** (2026-11-21): SMTP, Resend, SendGrid and Postmark; Mailgun and Brevo next.
   AWS SES, Mailtrap and the self-hosted servers (Postal, Listmonk) are left until asked for;
   SMTP reaches most of them meanwhile.
5. **No retries in the base**: a send that failed may have been delivered (a timeout after the
   provider took it), so sending again is the caller's choice; a queue of leyyo/queue-mono, or the
   mail classes of `docs/todo.md` [1], is the place for it. A driver may retry what its provider
   documents as safe (an idempotency key) with `retryTool` of `@leyyo/util-retry`.
6. **Errors of the platform go through the driver** (2026-11-21): `mapError` returns the
   package's own classes and a `DeveloperError` as they are, asks `errorClassOf` for anything
   else, an error of `HttpClient` (`HttpClientTimeoutError`, an `HttpError` of a status) included,
   and returns an unmapped error of the platform as it is. Before, every `BaseError` came back as
   it was, so the HTTP drivers' errors never reached their mapping.
7. **A message without `to`** (2026-11-21): the base allows one with `cc` or `bcc` only; Resend,
   SendGrid and Postmark need a `to`, so their drivers refuse it with `EmailInvalidError`
   (`field: 'to'`) before the call, like the base's own checks. SMTP sends it.

## Drivers

### SMTP (`@leyyo/email-smtp`, 2026-11-21)

- nodemailer 10 (its own types; no `@types/nodemailer`), pooled by default (`pool`), STARTTLS
  when the server offers it, implicit TLS with `secure`. `connectTimeoutMs` (10 s) is nodemailer's
  `connectionTimeout` and `greetingTimeout`, `callTimeoutMs` also its `socketTimeout`; `0` leaves
  nodemailer's own limits.
- `open()` creates the transport and `verify()`s it (connect, greeting, STARTTLS, login), so a
  wrong host or password stops the start; `ping` verifies again; `disconnect` closes the pool.
- Addresses go to nodemailer as `{ name, address }`, so it encodes a name that is not ASCII
  (RFC 2047); the envelope is `wire.recipients`, so `bcc` never shows in a header.
- **Tags**: SMTP has none. They are dropped unless `tagsHeader` names the header the relay reads
  (`X-PM-Tag`, `X-Mailgun-Tag`), joined with `, `. A fixed `X-Tags` header was not chosen: it
  only shows internal tags to the recipient, and no relay reads it.
- **No requeue**: nodemailer's pool sends a message again when its connection closed while it was
  sent; the driver sets `maxRequeues: 0` (decision 5), `.native(...)` may turn it back on.
- **Errors**: `EAUTH` and the replies 530, 534, 535, 538 authentication; `ETIMEDOUT` of a silent
  socket timeout, while connecting or greeting unavailable (the server cannot be reached, like
  Node's socket codes); a reply about a rate or a quota (its words) and 552 quota; another 4xx
  (421, 450, 451, 452) unavailable; 550 and up rejected; `ECONNECTION`, `ESOCKET`, `EDNS` and
  socket codes unavailable; `EENVELOPE` without a reply rejected; the rest provider.
- Tests: an in-process `smtp-server` on a free port, the messages read back with `mailparser`.

### HTTP providers (`@leyyo/email-resend`, `-sendgrid`, `-postmark`, 2026-11-21)

- One `HttpClient` per connection, not attached to `httpClients`, without correlation id,
  baggage or retries (`retry: false` on every call); the `AbortSignal` of `deliver` is passed on,
  so a send the base gave up on stops. `callTimeoutMs` is also the client's `timeoutMs`.
- `errorClassOf`: `HttpClientTimeoutError` and `HttpClientCanceledError` timeout,
  `HttpClientNetworkError` unavailable, then the provider's own error (Resend's `name`,
  Postmark's `ErrorCode`), then `classOfStatus`. SendGrid's errors have no names: the status only.
- Every recipient is `accepted`: these APIs take a message whole or refuse it.
- **Resend**: no call at connect (a sending-only key reads nothing else), so no `pingServer`.
  Tags are `{ name, value }`: `kind=receipt` splits at the first `=`, `rental` is
  `{ name: 'rental', value: 'true' }`. `email_above_quota` (403) is a quota, `validation_error`
  403 (domain not verified) authentication.
- **SendGrid**: connect and ping read `GET /v3/scopes`; a key without `mail.send` is an
  authentication error. One personalization; an address is sent once, in the first of `to`, `cc`,
  `bcc` (SendGrid refuses duplicates). Tags are `categories`. The id is the `X-Message-Id` header
  of the 202.
- **Postmark**: the token in `X-Postmark-Server-Token`, no `Authorization`; connect and ping read
  `GET /server`. Lists are comma-joined `"Name" <address>` strings; `ContentID` is `cid:<id>`; an
  attachment without a type is `application/octet-stream` (Postmark needs one). One tag: the
  first. `ErrorCode` 10, 400, 401, 412, 1480 authentication, 300 and 406 rejected, 405 quota, 100
  unavailable, 101 provider; a 200 with a non-zero `ErrorCode` fails by it.
- Tests: a fake of each API on a local HTTP server (`vitestKit.useHttpServer` of `@leyyo/test`)
  through `@leyyo/http-fetch`.
