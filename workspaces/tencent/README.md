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

   ░██                                                      ░██
   ░██                                                      ░██
░████████░███████ ░████████  ░███████  ░███████ ░████████░████████
   ░██  ░██    ░██░██    ░██░██    ░██░██    ░██░██    ░██  ░██
   ░██  ░█████████░██    ░██░██       ░█████████░██    ░██  ░██
   ░██  ░██       ░██    ░██░██    ░██░██       ░██    ░██  ░██
    ░████░███████ ░██    ░██ ░███████  ░███████ ░██    ░██   ░████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 email
🟩 tencent
🟩 tencent-cloud
🟩 ses

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

# @leyyo/email-tencent

The [Tencent Cloud SES](https://www.tencentcloud.com/products/ses) driver of the Leyyo e-mail
senders: `SendEmail` of its API 3.0 (version `2020-10-02`) through the Tencent Cloud SDK
(`tencentcloud-sdk-nodejs-ses`). The API is signed with TC3-HMAC-SHA256 in the `Authorization`
header, which `HttpClient` of `@leyyo/http` does not let a caller write, so this driver, like the
SES driver, uses the vendor's SDK (`docs/design.md`). It extends `EmailBase` of `@leyyo/email`, so
it has the same `send`, setup, health check, metrics and errors as every e-mail driver.

```ts
import { EMAIL_TENCENT_CONFIG, EmailTencent } from '@leyyo/email-tencent';

EmailTencent.configure(EMAIL_TENCENT_CONFIG); // `main`, EMAIL_TENCENT_*
```

| Option          | `EMAIL_TENCENT_*` | Default                           | What it is                                                                      |
| --------------- | ----------------- | --------------------------------- | ------------------------------------------------------------------------------- |
| `secretId`      | `SECRET_ID`       | required                          | the SecretId of an API key of a CAM user (a secret)                             |
| `secretKey`     | `SECRET_KEY`      | required                          | the SecretKey                                                                   |
| `region`        | `REGION`          | required                          | the region of the sender domain (`ap-singapore`, `ap-hongkong`, `ap-guangzhou`) |
| `endpoint`      | `ENDPOINT`        | `https://ses.tencentcloudapi.com` | the address of the API                                                          |
| `from`          | `FROM`            | none                              | the sender of the messages that give none                                       |
| `triggerType`   | `TRIGGER_TYPE`    | Tencent's (`0`)                   | `1` for triggered messages (codes, receipts), `0` for others                    |
| `unsubscribe`   | `UNSUBSCRIBE`     | Tencent's                         | the language of the unsubscribe link Tencent adds, `0` none                     |
| `callTimeoutMs` | `CALL_TIMEOUT_MS` | 1 minute                          | one send; also the SDK's request limit; `0` for the SDK's 60 s                  |

The key, the region and the endpoint are sealed; the key is a secret. An account of Tencent Cloud
International uses `EMAIL_TENCENT_INTL_ENDPOINT` (`https://ses.intl.tencentcloudapi.com`; its
documentation names `ap-singapore` as the region). Opening makes no call, so `connectTimeoutMs` is
not used.

## Before you send: templates

Tencent sends with **templates** by default: a message with `template: { id, data }` (the
template's numeric id, its variables) and a `subject` is the path every account can take.
`Simple` content (an HTML and a text body given in the call) is **only open to accounts Tencent
configured for it** on request; another account gets `FailedOperation.WithOutPermission`
(`EmailAuthenticationError`, a setup problem) at the first send.

## How it sends

- **Signature**: the SDK signs with TC3-HMAC-SHA256 (`X-TC-Action: SendEmail`, `X-TC-Version`,
  `X-TC-Region`, `X-TC-Timestamp`). The send's `AbortSignal` is the SDK's `signal`;
  `callTimeoutMs` is its `reqTimeout`. The SDK tries once.
- **Fields**: `FromEmailAddress` is `Name <address>` (Tencent's form of an alias; a name with a `:`
  is refused, `field: 'from'`). `Destination`, `Cc` and `Bcc` are **addresses without names**
  (Tencent takes none); an address of `to` is not repeated in `Bcc` (Tencent refuses it). `ReplyToAddresses`
  is the address of `replyTo`. `Simple.Html` and `Simple.Text` are base64 of the bodies. The
  message's headers go to `SmtpHeaders` as JSON. A message to `cc` or `bcc` only is sent.
- **Attachments**: `{ FileName, Content }` in base64. Tencent has no content id: **an inline image
  arrives as an ordinary attachment** (as with Brevo). Tencent may refuse some file types and names
  (`FailedOperation.InvalidAttachName`, `EmailRejectedError`).
- **Tags**: Tencent has none; they are dropped.
- **Refused before the call** (`EmailInvalidError`): more than 50 `to` (`to`), 20 `cc` (`cc`) or 20
  `bcc` (`bcc`); more than 10 files, a file name longer than 255 characters or more than 4 MB of
  files in all (`attachments`, `EMAIL_TENCENT_MAX_ATTACHMENT_BYTES`: the request is at most 8 MB
  and base64 makes the files larger).
- **Answer**: `MessageId` is the `messageId`; every recipient is `accepted`. Tencent allows 20
  `SendEmail` calls a second.
- **Templates**: `Template: { TemplateID, TemplateData }` instead of `Simple`: the id is a number
  (another is refused, `field: 'template'`), the data JSON of 800 bytes at most (`field:
'template'`). `SendEmail` needs a `Subject` next to a template too (it may hold the template's
  variables): a template message without `subject` is refused (`field: 'subject'`) before the call.

## Errors

The `Error.Code` of Tencent's answer, exactly, then its family (the part before the first `.`),
then the HTTP status (`classOfStatus` of the base):

| Tencent                                                                                                                                                                                                                                                             | Error                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| `AuthFailure.*`, `UnauthorizedOperation.*`, `OperationDenied`, `FailedOperation.NotAuthenticatedSender`, `FailedOperation.IncorrectSender`, `FailedOperation.WithOutPermission`, `FailedOperation.NoAttachPermission`, `InvalidParameterValue.InvalidEmailIdentity` | `EmailAuthenticationError` |
| `RequestLimitExceeded`, `LimitExceeded`, `FailedOperation.ExceedSendLimit`, `FrequencyLimit`, `HighRejectionRate`, `TemporaryBlocked`, `InsufficientBalance`, `InsufficientQuota`                                                                                   | `EmailQuotaError`          |
| another `FailedOperation.*`, `InvalidParameter*`, `MissingParameter`, `UnknownParameter`, `UnsupportedOperation` (a refused address, file, size, link, ...)                                                                                                         | `EmailRejectedError`       |
| `ResourceUnavailable`, `ResourceInsufficient`; 502, 503; Tencent not reached                                                                                                                                                                                        | `EmailUnavailableError`    |
| `InternalError`, `FailedOperation.SendEmailErr`; another 5xx; an answer without a `MessageId`                                                                                                                                                                       | `EmailProviderError`       |
| 408, 504; the SDK's or the call's time limit                                                                                                                                                                                                                        | `EmailTimeoutError`        |

The SDK keeps only the message of an error of its HTTP library (`node-fetch`): a request that got
no answer is a timeout when the send's signal fired or the message says so, else unavailable.

Relied on: [SendEmail](https://www.tencentcloud.com/document/api/1084/39408) (the parameters, the
limits of recipients and files, `Simple` and templates, the error codes, the international domain
and region), the data types of SES (`Simple`, `Attachment`), the
[request structure of API 3.0](https://www.tencentcloud.com/document/product/1084/39391) and the
types of `tencentcloud-sdk-nodejs-ses` 4.1, read 2026-11-21.

## Tests

`emailSuite` and the driver's own checks run against a fake of the API 3.0 on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`), reached through `endpoint` (`http://127.0.0.1:...`)
with a fixed fake key: the SDK signs every request, the fake answers `{ Response: { MessageId } }`
or `{ Response: { Error } }`. No test reaches the network.

`test/live.test.ts` sends one real message through Tencent Cloud SES when these are all set, and
is skipped otherwise (the account must be allowed to send without a template);
`EMAIL_TENCENT_TEST_TEMPLATE_ID` (a template of the account) adds one message sent with it:

```sh
EMAIL_TENCENT_SECRET_ID=<SecretId> \
EMAIL_TENCENT_SECRET_KEY=<SecretKey> \
EMAIL_TENCENT_REGION=ap-singapore \
EMAIL_TENCENT_ENDPOINT=https://ses.intl.tencentcloudapi.com \
EMAIL_TENCENT_FROM=<a verified sender address> \
EMAIL_TENCENT_TEST_TO=<the recipient> \
EMAIL_TENCENT_TEST_TEMPLATE_ID=<a template id, optional> \
npx vitest run test/live.test.ts
```

Run it in `workspaces/tencent` (`ENDPOINT` for an international account). It prints neither the key
nor the addresses.
