# Design

E-mail senders of the Leyyo platform: SMTP servers and the HTTP APIs of e-mail providers, in the
same shape as the other leyyo data-source repos (`dsr`): a named connection set up with
`.configure(...)`, opened on its first send (at start when eager) and closed by the lifecycle, in a pool and in DI, with a health check,
metrics and mapped errors. Decided 2026-11-21.

## Packages

| Folder                  | Package                   | Class             | Library                                   | State |
| ----------------------- | ------------------------- | ----------------- | ----------------------------------------- | ----- |
| `workspaces/base`       | `@leyyo/email`            | `EmailBase`       | none                                      | built |
| `workspaces/smtp`       | `@leyyo/email-smtp`       | `EmailSmtp`       | `nodemailer`                              | built |
| `workspaces/resend`     | `@leyyo/email-resend`     | `EmailResend`     | `HttpClient` (no SDK)                     | built |
| `workspaces/sendgrid`   | `@leyyo/email-sendgrid`   | `EmailSendgrid`   | `HttpClient` (no SDK)                     | built |
| `workspaces/postmark`   | `@leyyo/email-postmark`   | `EmailPostmark`   | `HttpClient` (no SDK)                     | built |
| `workspaces/mailgun`    | `@leyyo/email-mailgun`    | `EmailMailgun`    | `HttpClient` (no SDK)                     | built |
| `workspaces/brevo`      | `@leyyo/email-brevo`      | `EmailBrevo`      | `HttpClient` (no SDK)                     | built |
| `workspaces/mailjet`    | `@leyyo/email-mailjet`    | `EmailMailjet`    | `HttpClient` (no SDK)                     | built |
| `workspaces/sparkpost`  | `@leyyo/email-sparkpost`  | `EmailSparkpost`  | `HttpClient` (no SDK)                     | built |
| `workspaces/mailtrap`   | `@leyyo/email-mailtrap`   | `EmailMailtrap`   | `HttpClient` (no SDK)                     | built |
| `workspaces/ses`        | `@leyyo/email-ses`        | `EmailSes`        | `@aws-sdk/client-sesv2`                   | built |
| `workspaces/azure`      | `@leyyo/email-azure`      | `EmailAzure`      | `HttpClient` (no SDK)                     | built |
| `workspaces/yandex`     | `@leyyo/email-yandex`     | `EmailYandex`     | `@leyyo/email-ses` (AWS SDK)              | built |
| `workspaces/gmail`      | `@leyyo/email-gmail`      | `EmailGmail`      | `HttpClient`, `nodemailer` (MIME)         | built |
| `workspaces/alibaba`    | `@leyyo/email-alibaba`    | `EmailAlibaba`    | `HttpClient`, `alibabaCloudSigner`        | built |
| `workspaces/tencent`    | `@leyyo/email-tencent`    | `EmailTencent`    | `HttpClient`, `tencentCloudSigner`        | built |
| `workspaces/acs`        | `@leyyo/email-acs`        | `EmailAcs`        | `HttpClient`, `azureHmacSigner`           | built |
| `workspaces/scaleway`   | `@leyyo/email-scaleway`   | `EmailScaleway`   | `HttpClient` (no SDK)                     | built |
| `workspaces/cloudflare` | `@leyyo/email-cloudflare` | `EmailCloudflare` | `HttpClient` (no SDK)                     | built |
| `workspaces/oracle`     | `@leyyo/email-oracle`     | `EmailOracle`     | `oci-emaildataplane`, `nodemailer` (MIME) | built |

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
- The options every driver shares: `from`, `eager`, `connectTimeoutMs` (enforced by the driver's
  library), `callTimeoutMs`. Each driver has its own config (`EMAIL_{DRIVER}_*`, `dsr.3.3`) with
  these fields; the base's only config is `EmailConfig`, `EMAIL_EAGER`, which wins over `eager`
  (decision 31).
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
  answers `memory-<n>`, and can fail the next send or every open; it opens at start unless
  `eager: false`; `emailSuite` is in
  `@leyyo/email-testing`, a test-only package (a dev dependency, with Vitest)
  is the behaviour every driver must pass.

## Decisions

1. **E-mail is a data-source area** (2026-11-21, `prv.6.1`): named connections (`main`, `alerts`,
   `marketing`), several providers side by side, not one provider of the application.
2. **SMTP through nodemailer**: the standard SMTP client of Node.js (pooling, TLS, DKIM, the
   encoding of headers and attachments); `@leyyo/email-smtp` installs it and re-exports it from `@leyyo/email-smtp/sdk` (decision 31).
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
   mail classes of `email-1` (`docs/todo.md` of leyyo/common-mono), is the place for it. A driver may retry what its provider
   documents as safe (an idempotency key) with `retryTool` of `@leyyo/util-retry`.
   Since 2026-12-25 the error of `send` says whether the message was refused, surely not sent or may
   have gone (`params.recipients`, as `@leyyo/sms`), so the caller can choose. `EmailSendJob`,
   `EmailNotificationChannel` and `mailQueue` do not send one again that may have gone, unless its `Message-ID` is
   the same on every try. No driver sends an idempotency key yet (Resend and SparkPost take one).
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
    bearer token, so it goes through `HttpClient` (decision 3); the token comes from
    `@leyyo/cloud-azure` (`bearerOf` on `credentialOf`, scope
    `https://graph.microsoft.com/.default`; moved off `oidcClientCredentials` on 2026-11-22, so a
    certificate, a workload or managed identity and the default chain work too), so the driver
    writes no token code. ACS can be
    another driver later (`@leyyo/email-acs`), with its own key or token.
13. **The sender of Graph is the mailbox of the URL** (2026-11-21): the driver sends from
    `wire.from.address` (the message's `from`, else the connection's), not always from the
    configured mailbox. Graph sends as the mailbox it is called on, so this needs no send-as right,
    and one app registration serves the mailboxes its access policy allows; refusing another `from`
    would only force one connection per mailbox. What the app may reach is the tenant's
    application access policy, not the driver's.

14. **The clouds' e-mail services** (2026-11-21): Google Workspace (Gmail API), Yandex Cloud
    Postbox, Alibaba Cloud DirectMail, Tencent Cloud SES and Azure Communication Services Email are
    drivers of their own, each mapping what its API has (copies, files, reply-to, headers, tags,
    regions) and refusing before the call what it has not (`EmailInvalidError` with the `field`).
    `emailSuite` takes the fields a driver refuses (`refuses`): its full message leaves them out,
    and a test checks that each one is refused.
15. **`Authorization` of `HttpClient`** (2026-11-21, updated 2026-11-22): `HttpClient` of
    `@leyyo/http` writes `Authorization` itself; a request or client header named `Authorization`
    is a developer error (`leyyo.http.client.reserved-header`). Up to 2.0.22 it wrote it only as
    `Bearer` of its `tokenProvider` or `Basic` of `basicAuth`, so an API that signs each request in
    that header could not go through it, and Tencent, ACS and Oracle took their vendors' HTTP
    layers, as SES took the AWS SDK. `@leyyo/http` 2.0.23 adds `signer` (`HttpClientConfig`): a
    `RequestSigner` that gets the method, the URL, the headers and the encoded body before every
    try and gives the headers to add, `Authorization` among them; `@leyyo/http-signers` 0.1 has the
    signers of the clouds (`tencentCloudSigner`, `azureHmacSigner`, `alibabaCloudSigner`,
    `huaweiCloudSigner`, `huaweiWsseSigner`, `awsSigV4Signer`), on `node:crypto` only. So:
    - a signature in the header goes through `signer`: Tencent's TC3-HMAC-SHA256 (decision 26),
      ACS's HMAC-SHA256 of the access key (decision 27), Alibaba's ACS3-HMAC-SHA256 (decision 28);
    - a bearer token goes through `tokenProvider`: Gmail (`@leyyo/cloud-gcp`), Graph and ACS with
      Entra ID (`@leyyo/cloud-azure`); a client has one kind of authentication, so a driver picks it by its options;
    - the exception for a vendor's HTTP layer stays only where the signer is not the whole reason:
      Amazon SES and Yandex Postbox keep the AWS SDK for its credential chain (decision 29), and
      Oracle keeps the OCI SDK, since OCI's request signature is not among the signers
      (decision 30).
      `@leyyo/http-signers` is a peer and a dev dependency of the drivers that use it, like
      `@leyyo/http` (one copy per process).
16. **Gmail: one token per sending mailbox** (2026-11-21): domain-wide delegation makes a token
    for one mailbox (`sub` of the JWT), so the driver keeps one per mailbox; the token provider of
    the one Gmail client reads the mailbox of the send on its way from an `AsyncLocalStorage`.
    Since 2026-11-22 the auth of each mailbox comes from `@leyyo/cloud-gcp` (`authOf` with
    `subject` the mailbox): `google-auth-library` signs the JWT and keeps the token, and the key is
    `EMAIL_GMAIL_CREDENTIALS_JSON` or ADC (`_CLIENT_EMAIL`, `_PRIVATE_KEY` and `_TOKEN_URL` are
    gone; the JWT had been signed with `node:crypto`). The MIME is nodemailer's
    `MailComposer` (`nodemailer` a dependency of `@leyyo/email-gmail`), its `Bcc` header kept,
    since Gmail sends to it and removes it. The sender is the mailbox of the URL, as with Graph
    (decision 13). The message goes base64url in `raw` of `messages/send`; the media upload
    (`/upload/...`, `message/rfc822`, up to 35 MB) is not used.
17. **Yandex Postbox extends the SES driver** (2026-11-21): Postbox speaks the SES v2 API with
    SigV4, so `EmailYandex extends EmailSes` with Postbox's address and region filled in
    (`resolved()`), the static key required, and its `deliver` refusing what Postbox's `SendEmail`
    does not take (a reply-to address, `Content-Disposition` and `Return-Path` headers, an inline
    file without HTML) and dropping the tags. `EmailSes`'s constructor takes the `tech` for it; the
    options keep the shape of `EmailSesOptions` (the keys optional in the type, checked when the
    connection opens: `leyyo.email.yandex.missing-key`), since the static `create` of a subclass
    must fit the parent's.
18. **Alibaba DirectMail over the RPC signature** (2026-11-21; the signature replaced by
    decision 28): `SingleSendMail` with the signature version 1.0 (HMAC-SHA1) in the form body,
    through `HttpClient`. The API has no `cc`
    and no files (only Alibaba's new SDKs upload them), at most 2 `bcc`, 100 `to`, 10 headers
    (`List-Unsubscribe`, `X-User-*`), so the rest is refused; SMTP covers it. The id is `EnvId`
    (the sending in DirectMail's records), `RequestId` without it.
19. **Tencent Cloud SES through its SDK** (2026-11-21; replaced by decision 26): TC3-HMAC-SHA256 needs the `Authorization`
    header (decision 15). Its older HmacSHA256 signature in the form body would fit `HttpClient`,
    but Tencent limits such a request to 1 MB (TC3: 10 MB), which would cut the 4 MB of files SES
    takes; so the SDK, with `reqTimeout` and the send's `signal`. Tencent sends templates by
    default (decision 25); `Simple` content is open only to accounts Tencent configured for it.
20. **ACS over the Azure SDK's HTTP pipeline, not `@azure/communication-email`** (2026-11-21;
    the pipeline replaced by decision 27, the rest stands):
    the access key signs in `Authorization` (decision 15). `@azure/communication-email` 1.1 sends
    through a long-running-operation poller whose `beginSend` always reads the operation once after
    the `202`, a second request against the resource's status limit for every message, and retries
    by default. The driver sends one `POST emails:send` through `createEmptyPipeline()` of
    `@azure/core-rest-pipeline` with only the signing policy of `@azure/communication-common` (or a
    bearer policy with the token of `oidcClientCredentials`), and returns the operation's id
    without polling. API version `2025-09-01`, the first GA with `contentId` of an attachment.
21. **Huawei Cloud has no e-mail API** (2026-11-21): its catalog of APIs (the generated SDKs,
    `huaweicloud-sdk-go-v3` `services/koomessage`) has none that sends an e-mail: KooMessage's APIs
    send intelligent messages, SMS and video messages; its e-mail is sent from the console or by
    SMTP (`sg-smtp.koomessage.7k2k1.cn`), and Simple Message Notification only mails the
    subscribers of a topic. No package; SMTP reaches it, as it reaches any cloud with SMTP (the
    README of `@leyyo/email-smtp`). The clouds without a send API (Huawei, IBM, DigitalOcean,
    Hetzner, OVHcloud, Akamai) are `np` items of `docs/todo.md` of leyyo/common-mono ("Future providers").
22. **Scaleway Transactional Email over `HttpClient`** (2026-11-21): `POST
/transactional-email/v1alpha1/regions/{region}/emails` with the secret key in `X-Auth-Token`
    (`fr-par`, its only region). The reply-to address goes as a `Reply-To` header in
    `additional_headers` (Scaleway's own example); attachments have no content id, so inline
    images arrive as ordinary attachments; the API takes 2 MB a message, so more than 1.5 MB of
    files is refused before the call. The id is the `message_id` of the first email of the answer
    (Scaleway answers one email per recipient, one Message-ID for all).
23. **Cloudflare Email Service over `HttpClient`** (2026-11-21): `POST
accounts/{accountId}/email/sending/send` of the API v4 with the API token as a bearer token
    (`tokenProvider`). Every field maps (inline images with `disposition: inline` and
    `content_id`); Cloudflare refuses a whole message with a header outside its list (or `X-...`),
    so the driver refuses it first, as it does 50 recipients and 18 MiB of files. The recipients in
    `permanent_bounces` and `suppressed_recipients` are not `accepted`. Email Sending is in public
    beta (2026-04).
24. **Oracle OCI Email Delivery through the OCI SDK** (2026-11-21): OCI has an HTTPS submission API
    (`SubmitEmail`, `SubmitRawEmail` of `20220926`), signed with OCI's request signature in
    `Authorization` (decision 15), so `oci-emaildataplane`. `SubmitRawEmail` with nodemailer's MIME
    takes every field (copies, files, inline images, headers; `SubmitEmail` has no files); the
    envelope's recipients go apart, so `bcc` is in no header. The SDK's retries are off (one
    attempt) and its circuit breaker too (`disableClientCircuitBreaker`); it has no per-request
    signal, so its fetch options get a `signal` getter that reads the send's signal from an
    `AsyncLocalStorage`. The body is the MIME as a string: the SDK signs only a string or a stream.
    The id is the `envelopeId`; the `suppressedRecipients` are not `accepted`. Authentication is
    the API signing key of a user (no `~/.oci/config`, no instance principal yet).
25. **Templates of the provider** (2026-11-21): `EmailMessage` has an optional
    `template?: EmailTemplate` (`{ id: string; data?: Record<string, unknown> }`): `id` is the
    provider's id or name of a stored template, as a string, `data` its variables. A message
    carries a template or its own content: with `template` the base refuses `text` and `html`
    (`EmailInvalidError`, `field: 'body'`), an empty id or `data` that is no object
    (`field: 'template'`), and `subject` is optional (most providers take it from the template);
    without `template` the rules stay as they were. Drivers get `WireEmail` as a union,
    `WireContentEmail` (`subject`, `text`, `html`) or `WireTemplateEmail` (`template` with `data`
    always present, `subject` when given), told apart by `template === undefined`, so a driver
    cannot read a body of a template message by mistake. Each driver maps what its provider's
    current API documents and refuses the rest before the call:
    - **Mapped**: Resend (`template: { id, variables }`, a subject overrides), SendGrid
      (`template_id`, `dynamic_template_data` of the personalization, no `content`), Postmark
      (`POST /email/withTemplate`, `TemplateId` for an id of digits else `TemplateAlias`,
      `TemplateModel`; a subject refused), Mailgun (`template`, `t:variables` JSON), Brevo
      (`templateId`, `params`), Mailjet (`TemplateID`, `TemplateLanguage: true`, `Variables`),
      SparkPost (`content.template_id`, `substitution_data`; a stored template applies nothing else
      of `content`, so the sender, reply-to and headers, the subject as a `Subject` header, go in
      `override`; its `CC` header cannot be set there, files are refused), Mailtrap
      (`template_uuid`, `template_variables`; a subject refused, the category dropped: the
      template has its own), SES (`Content.Template`, `TemplateName` or `TemplateArn` for an id
      starting `arn:`, `TemplateData` JSON, with headers and files; a subject refused), Tencent
      (`Template { TemplateID, TemplateData }` JSON of 800 bytes at most, instead of `Simple`; its
      `SendEmail` needs a subject next to it, so a template without one is refused) and Alibaba
      (`SingleSendMail` has `Template`, a JSON parameter with `TemplateId` and
      `TemplateData` of string values; it ignores `Subject` and the bodies with it but requires
      `Subject`, so the template's id stands in for a missing one).
    - **Numeric ids**: Brevo, Mailjet and Tencent number their templates; an id that is not a
      safe positive integer is refused (`field: 'template'`) through `numericTemplateId` of the
      base. Postmark takes both forms, so it chooses by the id.
    - **Refused** (`field: 'template'`, `refuseTemplate` of the base, and `'template'` in the
      suite's `refuses`): SMTP, Microsoft Graph, Gmail, ACS, Scaleway, Cloudflare, Oracle, and
      Yandex Postbox (its `Content.Template` takes only a template given whole in the request,
      `TemplateContent`, none stored by name).
    - Hooks and metrics are unchanged. `data` may hold personal data: nothing of the package logs a
      message, and the `$leyyo` view holds only the options, so it never prints the values.
    - The shared suite sends a template message (`templateId`, `templateSubject` of its target)
      unless the driver refuses it, and checks that a body next to a template never reaches the
      driver; a live test of a mapping driver sends one with `EMAIL_{DRIVER}_TEST_TEMPLATE_ID`.

26. **Tencent Cloud SES over `HttpClient`** (2026-11-22): `tencentcloud-sdk-nodejs-ses` is gone;
    one `HttpClient` per connection with `tencentCloudSigner` (service `ses`, action `SendEmail`,
    version `2020-10-02`, the connection's region) sends the JSON of `SendEmail` to `/` of the
    endpoint. TC3 keeps the 10 MB limit of a request, so the 4 MB of files stay; the older
    HmacSHA256 signature in the form body (1 MB) is still not used. Tencent answers its errors with
    `200` and `Response.Error`: the driver fails such an answer by its code (the codes and families
    of before); an error status maps by the code of its body, then the status. A request with no
    answer is now `HttpClientTimeoutError` or `HttpClientNetworkError`, no longer guessed from the
    message the SDK kept. Before the SDK was removed, `Sign.sign3` of
    `tencentcloud-sdk-nodejs-common` 4.1.220 (under `tencentcloud-sdk-nodejs-ses` 4.1.271) and
    `tencentCloudSigner` gave the same `Authorization` for a fixed `SendEmail` request, key and
    time; that value is a fixed vector of the driver's tests, which run without the SDK.
27. **ACS over `HttpClient`** (2026-11-22): `@azure/core-rest-pipeline` and
    `@azure/communication-common` are gone. With a connection string, `parseAzureConnectionString`
    reads it and `azureHmacSigner` signs every request; with Entra ID, `bearerOf` of
    `@leyyo/cloud-azure` is the `tokenProvider` (2026-11-22: `oidcClientCredentials` and
    `EMAIL_ACS_LOGIN_URL` gave way to the Entra ID options of `@leyyo/cloud-azure`, so a
    workload or managed identity works too; a connection string with them is
    `leyyo.email.acs.repeated-credential`). The request, the answer and the operation id are those of
    decision 20 (one `POST emails:send`, no polling). An error code is read from `error.code` of the
    body only: `HttpClient` keeps no headers of an error answer, so `x-ms-error-code` alone (an
    answer without a body) falls to the status. Plain `http:` off loopback is refused by the transport
    policy of `@leyyo/core` at attach (common-1660, 2026-12-02; the driver's own
    `leyyo.email.acs.insecure-endpoint` at connect before), as the pipeline refused it. Before the
    Azure packages were removed, the policy of `@azure/communication-common` 2.5.0 (with
    `@azure/core-rest-pipeline` 1.25.1) and `azureHmacSigner` gave the same `x-ms-date`,
    `x-ms-content-sha256` and `Authorization` for a fixed request, key and time; those values are
    a fixed vector of the driver's tests.
28. **Alibaba DirectMail on signature V3** (2026-11-22): Alibaba Cloud's SDK documents mark the
    RPC request syntax and signature V2 (HMAC-SHA1 in the parameters) as discontinued and send
    callers to V3 (ACS3-HMAC-SHA256), which takes RPC-style APIs with the parameters of
    `in: formData` in a form body. DirectMail takes it: Alibaba's own SDK of the API,
    `@alicloud/dm20151123` 1.11, sends `SingleSendMail` with V3 by default (`callApi` →
    `doRequest` of `@alicloud/openapi-client`, `style: RPC`, `reqBodyType: formData`, every
    parameter of the call in the form body, none in the query, no `RegionId`). So the driver sends
    that form body with `alibabaCloudSigner` (`x-acs-action`, `x-acs-version` `2015-11-23`), and
    the common parameters of V2 (`Format`, `AccessKeyId`, `Signature*`, `Timestamp`, `RegionId`) are
    gone; `regionId` of the options went with them (the address of the region's API says the
    region; a breaking change of 0.1). Before it was written, `getAuthorization` of
    `@alicloud/openapi-util` (what that SDK signs with) and `alibabaCloudSigner` gave the same
    `Authorization` for a fixed `SingleSendMail` form body, key, time and nonce; that value is a
    fixed vector of the driver's tests, which run without the SDK. No account was at hand, so a
    real send is still to be seen by the live test (`test/live.test.ts`).
29. **SES and Yandex Postbox keep the AWS SDK** (2026-11-22): `awsSigV4Signer` could sign SES's
    requests, but SigV4 was only half of decision 8: the AWS SDK brings AWS's credential chain
    (profiles, ECS and EC2 roles, the web identity of a Kubernetes service account, refreshed as
    they expire), which a signer does not. `@leyyo/email-ses` and `@leyyo/email-yandex` (which
    extends it) stay on `@aws-sdk/client-sesv2`. Since 2026-11-22 `@leyyo/email-ses` takes its
    region and credential fields from `@leyyo/cloud-aws` (`awsCredentials.fieldsOf`, adding a
    profile, a role and a web identity token file to the keys) and gives the SDK client
    `awsCredentials.sdkProviderOf(options)`; `@leyyo/email-yandex` keeps its own config with the
    static keys only (Postbox is not AWS and takes no chain), which reach the same provider.
30. **Oracle keeps the OCI SDK** (2026-11-22): OCI's request signature (draft-cavage HTTP
    signatures with the API signing key, RSA-SHA256 over chosen headers) is not among the signers of
    `@leyyo/http-signers` 0.1, so `@leyyo/email-oracle` stays on `oci-emaildataplane` (decision
    24). A signer of it in leyyo/http-mono would bring the driver to `HttpClient`.
31. **Opened on the first send** (2026-11-27, the leyyo `dsr.3.8` rule): a connection opens on
    its first `send` or `ping`, not at start, so an application that never sends loads no library
    or SDK (nodemailer, the AWS SDK, the OCI SDK, `MailComposer`), each loaded in the driver's
    `open()`. A wrong secret then shows on the first send; the start still reads the config and
    checks `from` of every connection (`$leyyo.verify()` in `EmailHost`), so a wrong setup never
    waits for a send. The driver's `direction` is `outbound`; `eager` (option), `EMAIL_{DRIVER}_EAGER`
    and `EMAIL_EAGER` (for every connection, it wins) open it at start through
    `connections.start` of `@leyyo/core`; `EmailMemory` opens at start too unless `eager: false`
    (`static defaultEager`), as it loads nothing. Concurrent first sends share one open; a message refused
    as invalid never opens it. The health check answers `UP` with `{ connection: 'idle' }` until
    the first open. A library a driver loads this way is re-exported only from its `/sdk` subpath
    (`@leyyo/email-smtp/sdk`), so the main entry never loads it.
32. **A connection attached after `EmailHost.connect` ran** (2026-12-23, record-39 of
    leyyo/common-mono; decided by proposal, by the session that works the todo, not by the user yet;
    the same design as `CacheHost` of cache-mono and `SearchHost` of search-mono): the host takes in
    what is attached late, instead of the application declaring `before: [EmailHost]` on its hook
    (which works, and stays allowed). Before, such a connection was never registered with
    `connections`, had no health check, was never opened when eager, and its first send failed. The
    pool tells the host of every attach through its own watch, `emails.$leyyo.watch`
    (`createAttachWatch` of `@leyyo/core` 2.0.269, the floor of the base since; the host watches
    from the moment it took its list until its shutdown hook). The host registers it with
    `connections` in the attach itself, so its first send opens it whichever hook uses it first, and
    gives it its health check; reading and checking its config (`$leyyo.verify()`, the sender too) and `connections.start` (the open of an eager one)
    run in the background. `EmailHost.connectLate`, a hook of `ready` and of `verify` (after every
    ready hook), waits for them and throws the first failure, so a wrong config or an eager required
    one that cannot open fails the start with its own error. After `verify` nothing waits: the
    failure is logged as an error (`an e-mail connection attached after the start failed`) and the
    send fails with it; the next one tries again. The shutdown hook closes everything attached, late
    ones included, and ends the watch: one attached after it is not opened (email-t313 …
    email-t315). Not covered: a host that is itself first loaded inside a hook (a plain `import()`
    with no static import of `@leyyo/email` anywhere) has no bootstrap hook in that start, so
    nothing watches. Known limit, kept on purpose: a connection attached while the application runs
    gets no decorated classes.
33. **The code of the provider ends the message, its text does not** (2026-12-29, email-361): a
    list of failed work keeps little of an error (its class, at most its message), so `mapError`
    puts the `reason` at the end of the message; for SMTP it is the reply code and the enhanced
    status of RFC 3463 (`550 5.1.1`). The text of the reply (`No such user here`) is not kept: it
    is free text of another server that often names the recipient, also without an `@`, so masking
    cannot be relied on, and the enhanced status says the same without personal data. The text
    stays in the log, in the cause of the error.

## Drivers

### SMTP (`@leyyo/email-smtp`, 2026-11-21)

- nodemailer 10 (its own types; no `@types/nodemailer`), pooled by default (`pool`), STARTTLS
  when the server offers it, implicit TLS with `secure`. `connectTimeoutMs` (10 s) is nodemailer's
  `connectionTimeout` and `greetingTimeout`, `callTimeoutMs` also its `socketTimeout`; `0` leaves
  nodemailer's own limits.
- `open()` loads nodemailer, creates the transport and `verify()`s it (connect, greeting,
  STARTTLS, login), so a wrong host or password fails the open (at start when eager, else the
  first send); `ping` verifies again; `disconnect` closes the pool.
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
  `@leyyo/cloud-azure` (`azureCredentials.bearerOf(azureCredentials.credentialOf(options), scope)`:
  `@azure/identity` gets it, kept until five minutes before it expires, one request for concurrent
  sends; 2026-11-22). `EMAIL_AZURE_LOGIN_URL` gave way to `EMAIL_AZURE_AUTHORITY_HOST`. A given
  `tenantId` is checked to be an id or a domain. The errors of `@azure/identity` are told by name:
  a network code in them is `EmailUnavailableError`, the rest `EmailAuthenticationError`.
- Connect takes the first token within `connectTimeoutMs` (a wrong tenant, client or secret fails
  the open); the mailbox shows only at the first send (decision 11: no Graph call every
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

### Clouds (`-yandex`, `-gmail`, `-alibaba`, `-tencent`, `-acs`, 2026-11-21)

- **Yandex Postbox**: `EmailSes` with `https://postbox.cloud.yandex.net` and `ru-central1`; Postbox's
  errors come as `{ Code, message }` in the body, which the AWS SDK reads as the error's name, so
  the SES mapping holds. No call at connect.
- **Gmail**: connect reads the key and takes the token of `from`; without `from` an eager connect
  takes a token of the service account itself (no mailbox), so a wrong key still stops the start,
  and a lazy one takes none before its first send. `ping` asks for the token of `from` again. Token errors of Google (a 4xx: `invalid_grant`, `unauthorized_client`, `access_denied`)
  are authentication; Gmail's errors by `error.errors[0].reason`, then `error.status`, then the
  status, so a 403 `rateLimitExceeded` is a quota. Tags are dropped (no labels when sending).
- **Alibaba**: `HttpClient` with `alibabaCloudSigner`, signature V3 (decision 28); no call at
  connect. `FromAlias` is the sender's name (15 characters at most),
  `ReplyToAddress=false` with the message's `ReplyAddress`, the first tag as `TagName`, the headers
  as JSON. Codes by their start: `InvalidAccessKeyId`, `SignatureDoesNotMatch`, `Forbidden`,
  `InvalidMailAddress.NotFound` (an unconfigured sender) authentication, `Throttling` quota,
  `ServiceUnavailable` unavailable, `InternalError` provider. The exported addresses: Hangzhou,
  Singapore, Frankfurt.
- **Tencent**: `HttpClient` with `tencentCloudSigner` (decision 26); no call at connect. Addresses without names (Tencent takes none), an address of `to`
  left out of `Bcc`, base64 bodies, headers as JSON in `SmtpHeaders`, inline files as ordinary
  attachments, tags dropped; 50 `to`, 20 `cc`, 20 `bcc`, 10 files, 4 MB refused before the call.
  Codes exactly, then by family, also on a `200` with `Response.Error`; then the status.
- **ACS**: `HttpClient` with `azureHmacSigner` or the Entra ID token (decision 27); no call at connect with the key, the first token with Entra ID.
  Plain `http:` only to the loopback (the tests). 50 recipients and 7.5 MB of files refused before
  the call; tags dropped; the operation's id is the `messageId`.
- Tests: fakes on local HTTP servers for each (Gmail's and Graph's tokens come from spies on
  `@leyyo/cloud-gcp` and `@leyyo/cloud-azure`, whose libraries reach no local server; the fakes of Alibaba, Tencent and ACS compute the signature again apart from the
  drivers and the signers, and the tests of Alibaba, Tencent and ACS keep a vector made with the
  vendor's SDK); a
  `test/live.test.ts` per driver sends one real message when its `EMAIL_{DRIVER}_*` and
  `EMAIL_{DRIVER}_TEST_TO` are set.
- **Scaleway**: no call at connect; `type` of its errors (`denied_authentication`,
  `permissions_denied` authentication, `quotas_exceeded` quota, `invalid_arguments` rejected,
  `transient_state` unavailable), a 404 authentication (another project or region), then the status.
- **Cloudflare**: no call at connect; `errors[0].code` (10101, 10102, 10103, 10105, 10203, 10207,
  10000 authentication; 10004 quota; 10001, 10200 to 10202 rejected; 10100 unavailable; 10002,
  10003 provider), also on a 200 with `success: false`, then the status.
- **Oracle**: no call at connect; `serviceCode` of `OciError` (`NotAuthenticated`,
  `NotAuthorizedOrNotFound` authentication, `TooManyRequests`, `LimitExceeded` quota,
  `InvalidParameter` rejected), then `statusCode`; a request with no answer comes from the SDK as
  a plain object with the message of `fetch`, unavailable (timeout when it says so).
