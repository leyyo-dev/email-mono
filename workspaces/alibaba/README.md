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

          ░██░██░██                 ░██
          ░██   ░██                 ░██
 ░██████  ░██░██░████████  ░██████  ░████████  ░██████
      ░██ ░██░██░██    ░██      ░██ ░██    ░██      ░██
 ░███████ ░██░██░██    ░██ ░███████ ░██    ░██ ░███████
░██   ░██ ░██░██░███   ░██░██   ░██ ░███   ░██░██   ░██
 ░█████░██░██░██░██░█████  ░█████░██░██░█████  ░█████░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 email
🟩 alibaba
🟩 directmail
🟩 http

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

# @leyyo/email-alibaba

The [Alibaba Cloud DirectMail](https://www.alibabacloud.com/product/directmail) driver of the Leyyo
e-mail senders: `SingleSendMail` of its RPC API, signed with the AccessKey secret (HMAC-SHA1),
through `HttpClient` of `@leyyo/http`, without Alibaba's SDK. It extends `EmailBase` of
`@leyyo/email`, so it has the same `send`, setup, health check, metrics and errors as every e-mail
driver. The application attaches an http-client provider (`@leyyo/http-fetch`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { EMAIL_ALIBABA_CONFIG, EmailAlibaba } from '@leyyo/email-alibaba';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
EmailAlibaba.configure(EMAIL_ALIBABA_CONFIG); // `main`, EMAIL_ALIBABA_*
```

| Option                   | `EMAIL_ALIBABA_*`          | Default                    | What it is                                                |
| ------------------------ | -------------------------- | -------------------------- | --------------------------------------------------------- |
| `accessKeyId`            | `ACCESS_KEY_ID`            | required                   | the AccessKey id of a RAM user (a secret)                 |
| `accessKeySecret`        | `ACCESS_KEY_SECRET`        | required                   | the AccessKey secret                                      |
| `baseUrl`                | `BASE_URL`                 | `https://dm.aliyuncs.com/` | the address of the region's API                           |
| `regionId`               | `REGION_ID`                | none                       | `RegionId` of every request                               |
| `from`                   | `FROM`                     | none                       | the sender address of the messages that give none         |
| `clickTrace`             | `CLICK_TRACE`              | DirectMail's (off)         | track opens and clicks (`ClickTrace`)                     |
| `ipPoolId`               | `IP_POOL_ID`               | the shared pool            | the dedicated IP pool (`IpPoolId`)                        |
| `unsubscribeLinkType`    | `UNSUBSCRIBE_LINK_TYPE`    | DirectMail's               | `disabled` or `default` (`UnSubscribeLinkType`)           |
| `unsubscribeFilterLevel` | `UNSUBSCRIBE_FILTER_LEVEL` | DirectMail's               | `disabled`, `default`, `mailfrom`, `mailfrom_domain`, ... |
| `callTimeoutMs`          | `CALL_TIMEOUT_MS`          | 1 minute                   | one send; also the client's limit; `0` for none           |

The keys, the address and the region are sealed; the keys are secrets. Sender addresses and their
domains live in one region; the package exports the regions' addresses:

| Region             | Constant                           | Address                                   |
| ------------------ | ---------------------------------- | ----------------------------------------- |
| China (Hangzhou)   | `EMAIL_ALIBABA_BASE_URL`           | `https://dm.aliyuncs.com/`                |
| Singapore          | `EMAIL_ALIBABA_SINGAPORE_BASE_URL` | `https://dm.ap-southeast-1.aliyuncs.com/` |
| Germany, Frankfurt | `EMAIL_ALIBABA_FRANKFURT_BASE_URL` | `https://dm.eu-central-1.aliyuncs.com/`   |

Another region (Sydney, ...) is given as `baseUrl` from Alibaba's list of endpoints.

## How it sends

- **Signature**: the RPC signature of Alibaba Cloud (version 1.0, HMAC-SHA1): the parameters, the
  common ones included (`Format=JSON`, `Version=2015-11-23`, `AccessKeyId`, `SignatureMethod`,
  `SignatureVersion`, a `SignatureNonce` per request, a UTC `Timestamp`), sorted, percent-encoded
  (RFC 3986), signed with `{secret}&`, and sent with `Signature` in a form body
  (`application/x-www-form-urlencoded`). No `Authorization` header is needed, so `HttpClient` sends
  it as it is; the newer ACS3-HMAC-SHA256 signature would need one (`docs/design.md`).
- **Connect** makes no call: a RAM policy that allows only `dm:SingleSendMail` can read nothing
  else, so a wrong key shows at the first send, and `ping` only checks that the connection is open.
- **Fields**: `AccountName` is the sender address (the message's `from`, else the connection's) and
  must be configured in DirectMail; its name is `FromAlias`. `AddressType=1`. `ToAddress` holds the
  addresses of `to`, comma-separated, **without names** (DirectMail takes none). `ReplyToAddress` is
  `false` (not the console's reply-to address); the message's `replyTo` is `ReplyAddress` and
  `ReplyAddressAlias`. `HtmlBody` and `TextBody`. `BccAddress` the addresses of `bcc`. `Headers` is
  the message's headers as JSON. The first tag is `TagName` (it must exist in DirectMail); the
  others are dropped.
- **Refused before the call** (`EmailInvalidError`, with the `field`), as `SingleSendMail` cannot
  take them:

  | What                                                                                              | `field`       |
  | ------------------------------------------------------------------------------------------------- | ------------- |
  | no `to` (a message to `bcc` only), more than 100 `to`                                             | `to`          |
  | any `cc`: the API has no copies (SMTP has)                                                        | `cc`          |
  | more than 2 `bcc`                                                                                 | `bcc`         |
  | any attachment: only Alibaba's new SDKs upload files                                              | `attachments` |
  | more than 10 headers, or one other than `List-Unsubscribe`, `List-Unsubscribe-Post`, `X-User-...` | `headers`     |
  | a sender name longer than 15 characters                                                           | `from`        |
  | a subject longer than 256 characters                                                              | `subject`     |
  | a first tag other than letters, digits, `_`, `-` (1 to 128)                                       | `tags`        |

  A message that needs copies or files goes through DirectMail's SMTP with `@leyyo/email-smtp` (its
  README lists the hosts).

- **Answer**: `EnvId` (the id of the sending in DirectMail's records) is the `messageId`, else
  `RequestId`; every recipient is `accepted`.
- No retries (`docs/design.md`).
- **Templates**: `Template` (sent as JSON) with `TemplateId` and `TemplateData`, every value a
  string as DirectMail takes them (a number or a boolean is turned into one; an object or a list is
  refused, `field: 'template'`). DirectMail ignores `Subject` and the bodies with a template but
  needs `Subject`: the message's, else the template's id.

## Errors

DirectMail's `Code` (by its start) first, then the status (`classOfStatus` of the base):

| DirectMail                                                                                                                                                                                       | Error                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------- |
| `InvalidAccessKeyId.*`, `SignatureDoesNotMatch`, `IncompleteSignature`, `InvalidSecurityToken.*`, `Forbidden.*`, `NoPermission`, `InvalidMailAddress.NotFound`, `InvalidAccountName.*`; 401, 403 | `EmailAuthenticationError` |
| `Throttling.*`, `QuotaExceeded.*`; 429                                                                                                                                                           | `EmailQuotaError`          |
| another code with a 4xx (`InvalidReceiverName.Malformed`, `InvalidToAddress`, ...)                                                                                                               | `EmailRejectedError`       |
| `ServiceUnavailable`; 502, 503; DirectMail not reached                                                                                                                                           | `EmailUnavailableError`    |
| `InternalError`; another 5xx; an answer without `EnvId` and `RequestId`                                                                                                                          | `EmailProviderError`       |
| 408, 504; the client's or the call's time limit                                                                                                                                                  | `EmailTimeoutError`        |

`InvalidMailAddress.NotFound` is a sender address that is not configured (in this region): a setup
problem, so an authentication error.

Relied on: [SingleSendMail](https://www.alibabacloud.com/help/en/direct-mail/api-dm-2015-11-23-singlesendmail)
(its parameters and limits: 100 `to`, 2 `bcc`, no `cc`, attachments only through the new SDKs, 10
headers, 15 characters of `FromAlias`, 256 of `Subject`; `EnvId` and `RequestId`),
[the RPC signature](https://www.alibabacloud.com/help/en/direct-mail/sample-signature-request) and
[the API endpoints](https://www.alibabacloud.com/help/en/direct-mail/api-endpoints), read 2026-11-21.
The signature is checked against the example of Alibaba Cloud's RPC signature documentation
(`DescribeRegions`, `OLeaidS1JvxuMvnyHOwuJ+uX5qY=`).

## Tests

`emailSuite` and the driver's own checks run against a fake of the RPC API on a local HTTP server
(`vitestKit.useHttpServer` of `@leyyo/test`) through `@leyyo/http-fetch`; the fake computes the
signature again apart from the driver's code. No test reaches the network.

`test/live.test.ts` sends one real message through DirectMail when these are all set, and is
skipped otherwise; `EMAIL_ALIBABA_TEST_TEMPLATE_ID` (a template of the account) adds one message
sent with it:

```sh
EMAIL_ALIBABA_ACCESS_KEY_ID=<AccessKey id> \
EMAIL_ALIBABA_ACCESS_KEY_SECRET=<AccessKey secret> \
EMAIL_ALIBABA_BASE_URL=https://dm.ap-southeast-1.aliyuncs.com/ \
EMAIL_ALIBABA_FROM=<a sender address configured in DirectMail> \
EMAIL_ALIBABA_TEST_TO=<the recipient> \
EMAIL_ALIBABA_TEST_TEMPLATE_ID=<a template id, optional> \
npx vitest run test/live.test.ts
```

Run it in `workspaces/alibaba` (`BASE_URL` only outside Hangzhou). It prints neither the secret nor
the addresses.
