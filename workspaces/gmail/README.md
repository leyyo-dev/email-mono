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

                                   ░██░██
                                      ░██
 ░████████░█████████████  ░██████  ░██░██
░██    ░██░██   ░██   ░██      ░██ ░██░██
░██    ░██░██   ░██   ░██ ░███████ ░██░██
░██   ░███░██   ░██   ░██░██   ░██ ░██░██
 ░█████░██░██   ░██   ░██ ░█████░██░██░██
       ░██
 ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 email
🟩 gmail
🟩 google-workspace
🟩 http

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

# @leyyo/email-gmail

The Google Workspace driver of the Leyyo e-mail senders: `messages.send` of the
[Gmail API](https://developers.google.com/workspace/gmail/api) with a service account and
domain-wide delegation, through `HttpClient` of `@leyyo/http`, without Google's SDKs. It extends
`EmailBase` of `@leyyo/email`, so it has the same `send`, setup, health check, metrics and errors
as every e-mail driver. The application attaches an http-client provider (`@leyyo/http-fetch`,
`@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { EMAIL_GMAIL_CONFIG, EmailGmail } from '@leyyo/email-gmail';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
EmailGmail.configure(EMAIL_GMAIL_CONFIG); // `main`, EMAIL_GMAIL_*
```

| Option             | `EMAIL_GMAIL_*`      | Default                                  | What it is                                             |
| ------------------ | -------------------- | ---------------------------------------- | ------------------------------------------------------ |
| `clientEmail`      | `CLIENT_EMAIL`       | required                                 | the e-mail of the service account (`client_email`)     |
| `privateKey`       | `PRIVATE_KEY`        | required                                 | its private key, PEM (`private_key`; a secret)         |
| `from`             | `FROM`               | none                                     | the mailbox that sends the messages that give none     |
| `tokenUrl`         | `TOKEN_URL`          | `https://oauth2.googleapis.com/token`    | the token endpoint, also the `aud` of the JWT (a test) |
| `apiUrl`           | `API_URL`            | `https://gmail.googleapis.com/gmail/v1/` | the address of the Gmail API (a test)                  |
| `connectTimeoutMs` | `CONNECT_TIMEOUT_MS` | 10 s                                     | the first token, at connect                            |
| `callTimeoutMs`    | `CALL_TIMEOUT_MS`    | 1 minute                                 | one send; also the clients' limit; `0` for none        |

Every option but `from` and the limits is sealed. The private key may hold its line breaks escaped
(`\n`), as an environment variable holds `private_key` of the key file; a value that is no PEM key
stops the start (`leyyo.email.gmail.invalid-private-key`). The clients send no correlation id and
no baggage.

## Setting up the domain

1. Create a service account in a Google Cloud project, enable the Gmail API there and create a JSON
   key: `client_email` and `private_key` are the options.
2. In the Admin console of Google Workspace (Security, API controls, Domain-wide delegation), add
   the **numeric client id** of the service account with the scope
   `https://www.googleapis.com/auth/gmail.send`, and nothing more.
3. The senders are mailboxes of the domain with Gmail (a user, or a Google group's address the
   user may send as). Delegation lets the account act as any mailbox of the domain; keep the key as
   a secret and the scope at `gmail.send`.

## How it sends

- **Token**: a JWT signed with `node:crypto` (RS256: `iss` the service account, `sub` the sending
  mailbox, `scope` `gmail.send`, `aud` the token endpoint, valid an hour), exchanged at
  `oauth2.googleapis.com/token` (`grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer`). One
  token **per mailbox**, kept until a minute before it expires; concurrent sends of a mailbox share
  one request. The token goes to Gmail as `Authorization: Bearer ...` through the client's
  `tokenProvider`.
- **Connect** reads the key and, when the options give `from`, takes its token within
  `connectTimeoutMs`: a wrong key, a missing delegation or a mailbox not in the domain stops the
  start. Without `from` nothing is asked. **`ping`** asks for the token of `from` again (the kept
  one, or a new one when it is due); Gmail has no call a `gmail.send` token may make besides
  sending.
- **Sender**: `POST users/{from}/messages/send`, where `from` is the message's sender, else the
  connection's: a message with its own `from` is sent as that mailbox of the domain, with its own
  token.
- **Message**: the MIME is written by nodemailer's `MailComposer` (names encoded, attachments and
  inline images with `cid`, the message's headers) and sent base64url in `raw`. The `Bcc` header
  is kept in the MIME: Gmail sends to it and removes it from the copies. A message to `cc` or `bcc`
  only is sent.
- **Tags**: Gmail has none (labels cannot be set when sending); they are dropped.
- **Answer**: the `id` of the sent `Message` is the `messageId` (Gmail's own id, what its API
  takes); every recipient is `accepted`. Gmail's limits (the size of a message, the messages a day
  of a mailbox) are answered by Gmail (`EmailRejectedError`, `EmailQuotaError`).
- No retries (`docs/design.md`).
- **Templates**: refused (`field: 'template'`) before the call: `messages.send` of Gmail has no
  stored templates.

## Errors

A refused token request (Google's `invalid_grant`, `unauthorized_client`, `access_denied`, a 4xx)
is `EmailAuthenticationError`. Gmail's errors by the `reason` of the first error, then the
`status` of the answer, then the HTTP status (`classOfStatus` of the base):

| Gmail                                                                                                                                        | Error                      |
| -------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| `authError`, `insufficientPermissions`, `domainPolicy`, `accessNotConfigured`, `forbidden`; `UNAUTHENTICATED`, `PERMISSION_DENIED`; 401, 403 | `EmailAuthenticationError` |
| `rateLimitExceeded`, `userRateLimitExceeded`, `dailyLimitExceeded`, `quotaExceeded`; `RESOURCE_EXHAUSTED`; 429                               | `EmailQuotaError`          |
| `failedPrecondition`, `invalidArgument`, `badRequest`, `invalid`; `INVALID_ARGUMENT`, `FAILED_PRECONDITION`; another 4xx                     | `EmailRejectedError`       |
| `UNAVAILABLE`; 502, 503; Google not reached                                                                                                  | `EmailUnavailableError`    |
| `backendError` with 500; another 5xx; an answer without an id or a token                                                                     | `EmailProviderError`       |
| `DEADLINE_EXCEEDED`; 408, 504; the client's, the call's or the connect's time limit                                                          | `EmailTimeoutError`        |

A 403 with `rateLimitExceeded` is a quota, not an authentication error: the reason comes first.

Relied on: [users.messages.send](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/send)
and its discovery document (the paths, the scopes, `raw` as base64url, the upload limit of 35 MB),
[using OAuth 2.0 for server to server applications](https://developers.google.com/identity/protocols/oauth2/service-account)
(the JWT, its claims, the grant, the token errors) and
[handling errors of the Gmail API](https://developers.google.com/workspace/gmail/api/guides/handle-errors),
read 2026-11-21.

## Tests

`emailSuite` and the driver's own checks run against fakes of Google's token endpoint and of the
Gmail API on local HTTP servers (`vitestKit.useHttpServer` of `@leyyo/test`) through
`@leyyo/http-fetch`. The tests make an RSA key pair; the fake token endpoint verifies the JWT's
RS256 signature with its public key and reads the claims; the MIME of `raw` is read back with
`mailparser`. No test reaches the network.

`test/live.test.ts` sends one real message through Gmail when these are all set, and is skipped
otherwise:

```sh
EMAIL_GMAIL_CLIENT_EMAIL=<client_email of the key file> \
EMAIL_GMAIL_PRIVATE_KEY="<private_key of the key file>" \
EMAIL_GMAIL_FROM=<a mailbox of the domain> \
EMAIL_GMAIL_TEST_TO=<the recipient> \
npx vitest run test/live.test.ts
```

Run it in `workspaces/gmail`. It prints neither the key nor the addresses.
