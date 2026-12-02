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

                                     ░██
                                     ░██
░██    ░██ ░██████  ░████████  ░████████ ░███████░██    ░██
░██    ░██      ░██ ░██    ░██░██    ░██░██    ░██░██  ░██
░██    ░██ ░███████ ░██    ░██░██    ░██░█████████ ░█████
░██   ░███░██   ░██ ░██    ░██░██   ░███░██       ░██  ░██
 ░█████░██ ░█████░██░██    ░██ ░█████░██ ░███████░██    ░██
       ░██
 ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 email
🟩 yandex
🟩 postbox
🟩 ses
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/email-yandex

The [Yandex Cloud Postbox](https://yandex.cloud/en/docs/postbox/) driver of the Leyyo e-mail
senders: `SendEmail` of Postbox's Amazon SES v2 compatible API. `EmailYandex` extends `EmailSes` of
`@leyyo/email-ses`, so the AWS SDK signs every request with SigV4 and the driver adds only
Postbox's address, its region and what Postbox does not take. It has the same `send`, setup,
health check, metrics and errors as every e-mail driver.

```ts
import { EMAIL_YANDEX_CONFIG, EmailYandex } from '@leyyo/email-yandex';

EmailYandex.configure(EMAIL_YANDEX_CONFIG); // `main`, EMAIL_YANDEX_*
```

| Option                 | `EMAIL_YANDEX_*`         | Default                            | What it is                                                                                                    |
| ---------------------- | ------------------------ | ---------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `accessKeyId`          | `ACCESS_KEY_ID`          | required                           | the id of a static access key (a secret)                                                                      |
| `secretAccessKey`      | `SECRET_ACCESS_KEY`      | required                           | the secret of the static access key                                                                           |
| `region`               | `REGION`                 | `ru-central1`                      | the region the requests are signed for                                                                        |
| `endpoint`             | `ENDPOINT`               | `https://postbox.cloud.yandex.net` | the address of the API (a test server)                                                                        |
| `insecure`             | `INSECURE_REASON`        | none                               | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` endpoint off loopback |
| `configurationSetName` | `CONFIGURATION_SET_NAME` | the one linked to the address      | the configuration of every message                                                                            |
| `from`                 | `FROM`                   | none                               | the sender of the messages that give none                                                                     |
| `connectTimeoutMs`     | `CONNECT_TIMEOUT_MS`     | 10 s                               | the connect of every request                                                                                  |
| `callTimeoutMs`        | `CALL_TIMEOUT_MS`        | 1 minute                           | one send; also the SDK's request limit; `0` none                                                              |
| `eager`                | `EAGER`                  | `false`                            | open at start, not on the first send; `EMAIL_EAGER` wins                                                      |

Since 2026-12-02 (common-1660) an `endpoint` that leaves the machine without TLS (`http://` off loopback) is refused when the connection is attached, or at start for a config (`leyyo.core.transport.refused`); before, it went to the SDK as it was. `insecure: { reason }` (`EMAIL_YANDEX_INSECURE_REASON`) or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

The keys, the region and the endpoint are sealed; the keys are secrets. The keys are required:
Postbox takes no AWS credential chain, and without them the SDK would read `AWS_*` of another
cloud, so a connection without them stops the start (`leyyo.email.yandex.missing-key`).
`.native({ ... })` passes the AWS SDK's own client config, as for `@leyyo/email-ses`.

## Setting up Postbox

1. Create a service account in the folder of Postbox and give it a role that may send
   (`postbox.sender`).
2. Create a static access key of the service account: its id and secret are `ACCESS_KEY_ID` and
   `SECRET_ACCESS_KEY`.
3. Create an address (a verified domain with its DKIM record) in Postbox; `from` is an address of
   that domain.

## How it sends

- As `@leyyo/email-ses` (`Content.Simple` with `Headers` and `Attachments`, mailboxes as
  `"Name" <address>`, `ConfigurationSetName`, one attempt, the send's `AbortSignal`), with these
  differences of Postbox:
- **No reply-to address**: Postbox's `SendEmail` has no `ReplyToAddresses` and refuses a
  `Reply-To` header, so a message with `replyTo` is refused before the call (`EmailInvalidError`,
  `field: 'reply-to'`) rather than sent without it. (Postbox's `SendBulkEmail` has
  `ReplyToAddresses`; this driver sends one message at a time.)
- **No tags**: `SendEmail` documents no `EmailTags`; the tags are dropped.
- **Headers**: Postbox refuses `Content-Disposition` and `Return-Path` besides the headers the base
  already refuses (`From`, `To`, `Cc`, `Bcc`, `Reply-To`, `Subject`, `Date`, `Message-ID`,
  `MIME-Version`, `Content-Type`); such a header is refused with `field: 'headers'`.
- **Inline files** need an HTML body: an attachment with a `contentId` in a message without `html`
  is refused with `field: 'attachments'`.
- Only `UTF-8` is taken as a charset (the SES driver sends nothing else). An attachment without a
  type is sent without `ContentType`; Postbox guesses it.
- **Limits** of a new account (Postbox's quotas, raised on request): 200 recipients and 30 MB per
  message, 1 message per second, 200 messages a day. A message above them is refused by Postbox
  (`EmailRejectedError`, `EmailQuotaError`).
- **Answer**: `{ MessageId }` is the `messageId`; every recipient is `accepted`. No call at connect.
- **Templates**: refused (`field: 'template'`) before the call: Postbox takes only a template given
  whole in the request (`TemplateContent`), none stored.

## Errors

As `@leyyo/email-ses`: Postbox answers `{ Code, message }`, and the SDK reads the code from the
body. `MessageRejected`, `BadRequestException` rejected; `MailFromDomainNotVerifiedException`,
`AccountSuspendedException`, `NotFoundException` (a configuration) and the signature errors
authentication; `SendingPausedException`, `LimitExceededException`, `TooManyRequestsException`
quota; then the status.

Relied on: [SendEmail of the SES-compatible API](https://yandex.cloud/en/docs/postbox/aws-compatible-api/api-ref/send-email)
(its fields, the refused headers, the attachments, the errors),
[SendBulkEmail](https://yandex.cloud/en/docs/postbox/aws-compatible-api/api-ref/send-bulk-email),
[the AWS-compatible API](https://yandex.cloud/en/docs/postbox/aws-compatible-api/) (the address and
SigV4 with a static key) and [quotas and limits](https://yandex.cloud/en/docs/postbox/concepts/limits),
read 2026-11-21.

## Tests

`emailSuite` and the driver's own checks run against a fake of the API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`), reached through `endpoint` with a fixed fake key: the
SDK signs every request for `ru-central1`, the fake answers Postbox's JSON and its errors in the
body. No test reaches the network.

`test/live.test.ts` sends one real message through Postbox when these are all set, and is skipped
otherwise:

```sh
EMAIL_YANDEX_ACCESS_KEY_ID=<static key id> \
EMAIL_YANDEX_SECRET_ACCESS_KEY=<static key secret> \
EMAIL_YANDEX_FROM=<an address of the verified domain> \
EMAIL_YANDEX_TEST_TO=<the recipient> \
npx vitest run test/live.test.ts
```

Run it in `workspaces/yandex`. It prints neither the key nor the addresses.
