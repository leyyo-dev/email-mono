# Design

E-mail senders of the Leyyo platform: SMTP servers and the HTTP APIs of e-mail providers, in the
same shape as the other leyyo data-source repos (`dsr`): a named connection set up with
`.configure(...)`, opened and closed by the lifecycle, in a pool and in DI, with a health check,
metrics and mapped errors. Decided 2026-11-21.

## Packages

| Folder                 | Package                  | Class            | Library                 | State |
| ---------------------- | ------------------------ | ---------------- | ----------------------- | ----- |
| `workspaces/base`      | `@leyyo/email`           | `EmailBase`      | none                    | built |
| `workspaces/smtp`      | `@leyyo/email-smtp`      | `EmailSmtp`      | `nodemailer`            | built |
| `workspaces/resend`    | `@leyyo/email-resend`    | `EmailResend`    | `HttpClient` (no SDK)   | built |
| `workspaces/sendgrid`  | `@leyyo/email-sendgrid`  | `EmailSendgrid`  | `HttpClient` (no SDK)   | built |
| `workspaces/postmark`  | `@leyyo/email-postmark`  | `EmailPostmark`  | `HttpClient` (no SDK)   | built |
| `workspaces/mailgun`   | `@leyyo/email-mailgun`   | `EmailMailgun`   | `HttpClient` (no SDK)   | built |
| `workspaces/brevo`     | `@leyyo/email-brevo`     | `EmailBrevo`     | `HttpClient` (no SDK)   | built |
| `workspaces/mailjet`   | `@leyyo/email-mailjet`   | `EmailMailjet`   | `HttpClient` (no SDK)   | built |
| `workspaces/sparkpost` | `@leyyo/email-sparkpost` | `EmailSparkpost` | `HttpClient` (no SDK)   | built |
| `workspaces/mailtrap`  | `@leyyo/email-mailtrap`  | `EmailMailtrap`  | `HttpClient` (no SDK)   | built |
| `workspaces/ses`       | `@leyyo/email-ses`       | `EmailSes`       | `@aws-sdk/client-sesv2` | built |
| `workspaces/azure`     | `@leyyo/email-azure`     | `EmailAzure`     | `HttpClient` (no SDK)   | built |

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
3. **HTTP providers without their SDKs**: Resend, SendGrid, Postmark, Mailgun, Brevo, Mailjet,
   SparkPost and Mailtrap are called through `HttpClient` of `@leyyo/http`, like `@leyyo/columnar-druid`. Their APIs are one or two
   JSON calls; the SDKs would bring their own HTTP stacks, retries and error shapes, and none of
   the platform's limits, logs or mocks. The base's `classOfStatus` and the `AbortSignal` of
   `deliver` make such a driver a mapping of `WireEmail` to the provider's JSON.
4. **First providers** (2026-11-21): SMTP, Resend, SendGrid and Postmark; then (the same day)
   Mailgun, Brevo, Mailjet, SparkPost, Mailtrap and Amazon SES. The self-hosted servers (Postal,
   Listmonk) are left until asked for; SMTP reaches them meanwhile.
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
   SendGrid, Postmark, Mailgun, Brevo, Mailjet, SparkPost and Mailtrap need a `to`, so their
   drivers refuse it with `EmailInvalidError` (`field: 'to'`) before the call, like the base's own
   checks. SMTP and SES send it.

8. **SES through the AWS SDK** (2026-11-21): the only driver with a vendor SDK. The SES API needs
   SigV4 signing of every request and AWS's credential chain (environment, profile, ECS and EC2
   roles, the web identity of a Kubernetes service account, refreshed as they expire); doing that
   by hand over `HttpClient` would copy the SDK's riskiest part. `@aws-sdk/client-sesv2` is a
   dependency of `@leyyo/email-ses` only, with `maxAttempts: 1` (decision 5). Its `module`
   condition points at files Node cannot load, so the Vitest config leaves that condition out,
   as in the other leyyo repos with the AWS SDK.
9. **The message id is the one the provider's own APIs take** (2026-11-21): Mailgun's `<id>` loses
   its angle brackets (its events and logs filter by `message-id` without them); Brevo's keeps them
   (its event filters take it so); Mailjet's is the `MessageUUID`, since its numeric `MessageID` is
   above 2^53 and `JSON.parse` of `HttpClient` rounds it.
10. **Regional APIs through `baseUrl`** (2026-11-21): Mailgun and SparkPost keep the domain or the
    account in one region (US or EU), reachable only through that region's address. `baseUrl`
    takes it, and the packages export the EU address (`EMAIL_MAILGUN_EU_BASE_URL`,
    `EMAIL_SPARKPOST_EU_BASE_URL`); SES has `region`.
11. **No call at connect without a free one** (2026-11-21): a driver reads something at connect
    only when every key that can send may read it (Postmark's server, SendGrid's scopes, Brevo's
    account). Resend, Mailgun, SparkPost, Mailtrap, Mailjet and SES make none: a sending-only key
    or policy can do nothing else, so a wrong key shows at the first send and `ping` only checks
    that the connection is open.

12. **Microsoft 365 through Microsoft Graph** (2026-11-21): `@leyyo/email-azure` sends with
    `POST users/{mailbox}/sendMail` of Graph, not Azure Communication Services (ACS) Email. A
    company on Microsoft 365 sends from its own Exchange Online mailboxes (`noreply@`, a shared
    mailbox) with the domain, SPF, DKIM and DMARC it already has, and the copies can land in Sent
    Items; ACS needs its own Azure resource, a domain verified there and its own sender addresses,
    and is a bulk sender like SES rather than "the company's mail". Graph is one JSON call with a
    bearer token, so it goes through `HttpClient` (decision 3); the token is the
    client-credentials grant of `oidcClientCredentials` of `@leyyo/http` (scope
    `https://graph.microsoft.com/.default`), so the driver writes no token code. ACS can be
    another driver later (`@leyyo/email-acs`), with its own key or token.
13. **The sender of Graph is the mailbox of the URL** (2026-11-21): the driver sends from
    `wire.from.address` (the message's `from`, else the connection's), not always from the
    configured mailbox. Graph sends as the mailbox it is called on, so this needs no send-as right,
    and one app registration serves the mailboxes its access policy allows; refusing another `from`
    would only force one connection per mailbox. What the app may reach is the tenant's
    application access policy, not the driver's.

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

### More HTTP providers (`-mailgun`, `-brevo`, `-mailjet`, `-sparkpost`, `-mailtrap`, 2026-11-21)

The shape of the first HTTP drivers (one `HttpClient` per connection, no retries, the signal
passed on, the provider's own error first and `classOfStatus` after it).

- **Mailgun**: Basic `api:<key>`; a multipart form (`FormData`, which `HttpClient` encodes as
  `multipart/form-data`), `to`, `cc`, `bcc` once per address, `h:Reply-To` and `h:<Header>`,
  `o:tag` per tag. Mailgun refers to an inline file by its file name, so a file with a `contentId`
  goes as `inline` under that id. Its errors have no names: the status, with 404 (a domain it does
  not know, or of the other region) as authentication.
- **Brevo**: the key in `api-key`; connect and ping read `GET /v3/account`. Mailboxes as
  `{ email, name }`, every tag in `tags`. Attachments are a name and base64 content only: no type,
  no content id, so an inline image arrives as an ordinary attachment. `code` of its errors:
  `unauthorized`, `permission_denied`, `account_under_validation` authentication,
  `not_enough_credits` quota, the parameter codes and `duplicate_request` rejected.
- **Mailjet**: Basic of the API and the secret key; one message per call
  (`{ Messages: [message] }`), files with a `contentId` in `InlinedAttachments`, a type always
  (`application/octet-stream`). Tags: the first as `CustomCampaign` (Mailjet's only group of a
  message; `CustomID` is a per-message id of the caller). `sandboxMode` sends `SandboxMode: true`.
  Its `ErrorCode`s name a field, not a kind: the `StatusCode` of the message's first error maps,
  then the answer's status; a 200 whose message is not `success` fails by that status.
- **SparkPost**: the key as the user of Basic with an empty password (SparkPost takes it so, and
  `HttpClient` writes `Authorization` only as Bearer or Basic). SparkPost builds a copy per
  recipient with its own `To`: `cc` and `bcc` recipients get `header_to` of the first `to`, the
  `CC` header lists the copies, `bcc` shows nowhere. Tags go on every recipient (`tags`), not
  `campaign_id` (one name). `total_accepted_recipients: 0` is a rejection. Codes 7001 and 1100
  authentication, 2101 and the status 420 quota.
- **Mailtrap**: a bearer token; `inboxId` sends to the sandbox (`POST /api/send/{inboxId}` of
  `sandbox.api.mailtrap.io`), where messages land in an inbox instead of being delivered. One
  category per message: the first tag. The first of `message_ids` is the id. Its errors are texts:
  the status only.

### Amazon SES (`@leyyo/email-ses`, 2026-11-21)

- `SendEmail` of the API v2 (`@aws-sdk/client-sesv2`, decision 8), always a simple message
  (`Content.Simple`): it takes `Attachments` (inline ones with `ContentDisposition: INLINE` and
  `ContentId`), so SES writes the MIME and no MIME builder (nodemailer's `MailComposer` and
  `Content.Raw`, the first plan) is needed.
- Credentials: the options' keys when given, else the SDK's chain; `.native(...)` passes the SDK's
  own config (a credentials provider, a logger) and warns about the keys the driver sets.
  `connectTimeoutMs` and `callTimeoutMs` are the request handler's `connectionTimeout` and
  `requestTimeout`; the send's `AbortSignal` is the SDK's `abortSignal`.
- Mailboxes as `"Name" <address>`, a name that is not ASCII as an RFC 2047 encoded word (SES does
  not encode it). Tags are `EmailTags` like Resend's (`kind=receipt`, `rental=true`);
  `configurationSetName` on every message. A message to `cc` or `bcc` only is sent.
- Errors by the SDK's `name`: `MessageRejected`, `BadRequestException` rejected; the unverified
  domain, a suspended account, a missing configuration set and the signature, token and access
  errors authentication; `TooManyRequestsException`, `LimitExceededException`,
  `SendingPausedException`, `ThrottlingException` quota; `TimeoutError` and `AbortError` timeout;
  a socket code unavailable; then the status of `$metadata`.
- Tests: a fake of the API v2 on a local HTTP server through the SDK's `endpoint`, with fixed fake
  credentials; the SDK signs, the fake answers `{ MessageId }` or an error through
  `x-amzn-ErrorType`.

### Microsoft Graph (`@leyyo/email-azure`, 2026-11-21)

- `POST users/{mailbox}/sendMail` with `{ message, saveToSentItems }` (`saveToSentItems` false by
  default), the mailbox encoded in the path with its `@` kept. The token comes from
  `oidcClientCredentials` (`tokenUrl` `{loginUrl}{tenantId}/oauth2/v2.0/token`, Basic
  authentication of the client, kept until a minute before it expires, one request for concurrent
  sends). `tenantId` is checked to be an id or a domain, so it cannot leave the path.
- Connect takes the first token within `connectTimeoutMs` (a wrong tenant, client or secret stops
  the start); the mailbox shows only at the first send (decision 11: no Graph call every
  `Mail.Send` app may make). `ping` asks the token provider again.
- One body: the HTML when given, else the text; the text alternative of a message with both is
  not sent. Attachments as `fileAttachment` (base64, `isInline` and `contentId` for inline
  images), at most 3 MB in all (`EMAIL_AZURE_MAX_ATTACHMENT_BYTES`; the request is about 4 MB at
  most), refused before the call with `field: 'attachments'`. Headers go to
  `internetMessageHeaders`, only `X-...` ones (others refused with `field: 'headers'`); tags are
  `categories`. A message to `cc` or `bcc` only is sent.
- The id is the `request-id` header of the 202 (Graph answers no body): Graph's request id, not
  the Internet message id.
- Errors: a refused token request (`OidcTokenRefusedError`) authentication; Graph's `error.code`
  (`ErrorAccessDenied`, `ErrorInvalidUser`, `MailboxNotEnabledForRESTAPI` and the token errors
  authentication; `ErrorInvalidRecipients`, `ErrorMessageSizeExceeded` rejected;
  `ApplicationThrottled` quota; `ServiceNotAvailable` unavailable); then a 404 authentication (a
  mailbox not in the tenant) and `classOfStatus`.
- Tests: fakes of Entra ID's token endpoint and of Graph on two local HTTP servers;
  `test/live.test.ts` sends one real message when `EMAIL_AZURE_TENANT_ID`, `_CLIENT_ID`,
  `_CLIENT_SECRET`, `_FROM` and `_TEST_TO` are set.
