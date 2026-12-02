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

 ░██████  ░█████████░██    ░██░██░████░███████
      ░██      ░███ ░██    ░██░███   ░██    ░██
 ░███████    ░███   ░██    ░██░██    ░█████████
░██   ░██  ░███     ░██   ░███░██    ░██
 ░█████░██░█████████ ░█████░██░██     ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 email
🟩 azure
🟩 microsoft-graph
🟩 http
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/email-azure

The Microsoft 365 (Exchange Online) driver of the Leyyo e-mail senders: `sendMail` of
[Microsoft Graph](https://learn.microsoft.com/graph/api/user-sendmail) with an application token
of Entra ID, through `HttpClient` of `@leyyo/http`, without Microsoft's SDKs. It extends
`EmailBase` of `@leyyo/email`, so it has the same `send`, setup, health check, metrics and errors
as every e-mail driver. The application attaches an http-client provider (`@leyyo/http-fetch`,
`@leyyo/http-axios`).

```ts
import { FetchProvider } from '@leyyo/http-fetch';
import { EMAIL_AZURE_CONFIG, EmailAzure } from '@leyyo/email-azure';

FetchProvider.create().client({ timeoutMs: 30_000 }).attach();
EmailAzure.configure(EMAIL_AZURE_CONFIG); // `main`, EMAIL_AZURE_*
```

| Option                      | `EMAIL_AZURE_*`               | Default                             | What it is                                                                                                    |
| --------------------------- | ----------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `tenantId`                  | `TENANT_ID`                   | the default chain's                 | the directory (tenant) id, or a domain of the tenant                                                          |
| `clientId`                  | `CLIENT_ID`                   | the default chain's                 | the application (client) id of the app registration                                                           |
| `clientSecret`              | `CLIENT_SECRET`               | none                                | a client secret of the app registration (a secret)                                                            |
| `clientCertificatePath`     | `CLIENT_CERTIFICATE_PATH`     | none                                | a PEM or PFX certificate of the app registration                                                              |
| `clientCertificatePassword` | `CLIENT_CERTIFICATE_PASSWORD` | none                                | the password of the certificate (a secret)                                                                    |
| `federatedTokenFile`        | `FEDERATED_TOKEN_FILE`        | none                                | a workload identity token file (AKS)                                                                          |
| `managedIdentityClientId`   | `MANAGED_IDENTITY_CLIENT_ID`  | none                                | a user-assigned managed identity                                                                              |
| `authorityHost`             | `AUTHORITY_HOST`              | `https://login.microsoftonline.com` | the Entra ID of a national cloud                                                                              |
| `from`                      | `FROM`                        | none                                | the mailbox that sends the messages that give none                                                            |
| `saveToSentItems`           | `SAVE_TO_SENT_ITEMS`          | `false`                             | keep a copy of every message in the mailbox's Sent Items                                                      |
| `graphUrl`                  | `GRAPH_URL`                   | `https://graph.microsoft.com/v1.0/` | the address of Graph (a national cloud, a test)                                                               |
| `insecure`                  | `INSECURE_REASON`             | none                                | `{ reason }`: the exception from the transport policy of `@leyyo/core` for an `http://` graphUrl off loopback |
| `connectTimeoutMs`          | `CONNECT_TIMEOUT_MS`          | 10 s                                | the first token, at connect                                                                                   |
| `callTimeoutMs`             | `CALL_TIMEOUT_MS`             | 1 minute                            | one send; also the client's limit; `0` for none                                                               |
| `eager`                     | `EAGER`                       | `false`                             | open at start, not on the first send; `EMAIL_EAGER` wins                                                      |

Since 2026-12-02 (common-1660) an `http://` `graphUrl` off loopback is refused when the connection is attached, or at start for a config (`leyyo.core.transport.refused`), not on its first call; `insecure: { reason }` (`EMAIL_AZURE_INSECURE_REASON`) or the trusted network of the deployment (`TRANSPORT_TRUSTED_HOSTS`) lets it through; loopback needs neither.

The credential options are those of `@leyyo/cloud-azure`: one source at most (a client secret
or certificate with `tenantId` and `clientId`, a federated token file, a managed identity);
without one `DefaultAzureCredential` (environment, workload identity, managed identity, then the
developer tools; `AZURE_TOKEN_CREDENTIALS=prod` keeps those out in production). Every option but
`from` and the limits is sealed; the secret and the certificate password are secrets. The client
sends no correlation id and no baggage: only the token. National clouds take both addresses, e.g.
`authorityHost` `https://login.microsoftonline.us` and `graphUrl`
`https://graph.microsoft.us/v1.0/`.

## Setting up the tenant

1. Register an application in Entra ID (App registrations) and add a client secret.
2. Give it the **application** permission `Mail.Send` of Microsoft Graph (not the delegated one),
   and grant **admin consent** for the tenant.
3. Limit it to the mailboxes it may send from. Without a limit, `Mail.Send` lets the app send as
   any mailbox of the tenant. Exchange Online's application access policy
   (`New-ApplicationAccessPolicy -AccessRight RestrictAccess -PolicyScopeGroupId <group>`), or its
   successor, RBAC for Applications, keeps it to a mail-enabled group; a mailbox outside it answers
   `ErrorAccessDenied` (`EmailAuthenticationError`).
4. The sender is a mailbox of the tenant with an Exchange Online license (a shared mailbox works).

## How it sends

- **Token**: `azureCredentials.bearerOf(azureCredentials.credentialOf(options), scope)` of
  `@leyyo/cloud-azure` is the client's `tokenProvider`, with the scope
  `https://graph.microsoft.com/.default`; `@azure/identity` gets the token (client secret,
  certificate, workload or managed identity, or the default chain). The token is kept until five
  minutes before it expires and renewed then; concurrent sends share one request. The driver
  writes no token code. The token requests go through `@azure/identity`'s own HTTP pipeline, not
  the http-client provider.
- **Connect** takes the first token within `connectTimeoutMs`, so a wrong tenant, client or secret
  fails the open (at start when the connection is eager, else on its first send). It cannot check the mailbox: Graph has no call that every `Mail.Send` app may
  make, so a wrong mailbox shows at the first send. **`ping`** asks the token provider again: the
  kept token, or a new one when it is due.
- **Sender**: `POST users/{from}/sendMail`, where `from` is the message's sender, else the
  connection's `from`. A message with its own `from` is sent from that mailbox (as far as the
  access policy allows) rather than refused: Graph sends as the mailbox of the URL, so no send-as
  right is needed, and one app can serve several mailboxes. The message's `from` carries the name;
  Exchange may show the mailbox's own display name instead.
- **Body**: Graph takes one body: the HTML when there is one (`contentType: 'HTML'`), the text
  otherwise (`'Text'`). **When both are given, the text is not sent**; Exchange builds no text
  alternative.
- **Message**: `subject`, `from`, `toRecipients`, `ccRecipients`, `bccRecipients`, `replyTo` as
  `{ emailAddress: { address, name } }`; `saveToSentItems` from the options. A message to `cc` or
  `bcc` only is sent (Graph allows it).
- **Attachments**: `#microsoft.graph.fileAttachment` with `name`, `contentType`
  (`application/octet-stream` when missing), `contentBytes` in base64, and `isInline` with
  `contentId` for an inline image. One `sendMail` request is at most about 4 MB, so the files of a
  message are at most 3 MB in all (`EMAIL_AZURE_MAX_ATTACHMENT_BYTES`; base64 makes them a third
  larger); a larger message is refused with `EmailInvalidError` (`field: 'attachments'`) before the
  call. Larger files need Graph's upload sessions on a draft, which this driver does not do.
- **Headers** go to `internetMessageHeaders`. Graph takes only custom headers, named `X-...`;
  another one (`List-Unsubscribe`) is refused with `EmailInvalidError` (`field: 'headers'`) before
  the call. Graph's documentation states no limit on their number; a refusal of Graph is
  `EmailRejectedError`.
- **Tags** are the message's `categories` (Outlook's categories, seen in the sender's copy).
- **Answer**: Graph answers `202` with no body. The `messageId` is the `request-id` header of the
  answer (else `client-request-id`): **the id of Graph's request, not the Internet message id**
  (`Message-ID` header). It is what Microsoft's support and Graph's logs take; the message's own id
  can be read from Sent Items when `saveToSentItems` is on. Every recipient is `accepted`.
- No retries (`docs/design.md`); `Retry-After` of a 429 is not kept, as the base has no place for
  it yet.
- **Templates**: refused (`field: 'template'`) before the call: `sendMail` of Graph has no stored
  templates.

## Errors

The `code` of Graph's error answer (`{ error: { code, message } }`) first, then the status
(`classOfStatus` of the base):

| Graph / Entra ID                                                                                                                                                                        | Error                      |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| A refused token request (400 or 401 of Entra ID: `invalid_client`, `AADSTS*`)                                                                                                           | `EmailAuthenticationError` |
| `ErrorAccessDenied`, `AccessDenied`, `Authorization_RequestDenied`, `InvalidAuthenticationToken`, `ErrorSendAsDenied`, `ErrorInvalidUser`, `MailboxNotEnabledForRESTAPI`; 401, 403, 404 | `EmailAuthenticationError` |
| `ErrorInvalidRecipients`, `ErrorMessageSizeExceeded`; another 4xx                                                                                                                       | `EmailRejectedError`       |
| `ApplicationThrottled`, `TooManyRequests`, `ErrorQuotaExceeded`; 429                                                                                                                    | `EmailQuotaError`          |
| `ServiceNotAvailable`, `ErrorServerBusy`; 502, 503; Entra ID or Graph not reached                                                                                                       | `EmailUnavailableError`    |
| `generalException`; another 5xx; a 202 without a request id; a token answer without `access_token`                                                                                      | `EmailProviderError`       |
| 408, 504; the client's, the call's or the connect's time limit                                                                                                                          | `EmailTimeoutError`        |

A 404 is a mailbox that is not in the tenant (or has no Exchange Online mailbox): a setup problem,
so an authentication error, not a rejection of the message.

Relied on: [user: sendMail](https://learn.microsoft.com/graph/api/user-sendmail),
[the message resource](https://learn.microsoft.com/graph/api/resources/message) and
[the client-credentials flow of Entra ID](https://learn.microsoft.com/entra/identity-platform/v2-oauth2-client-creds-grant-flow),
read 2026-11-21.

## Tests

`emailSuite` and the driver's own checks run against fakes of Entra ID's token endpoint and of
Graph on local HTTP servers (`vitestKit.useHttpServer` of `@leyyo/test`) through
`@leyyo/http-fetch`; they check the token request (the form body, the scope, Basic), the bearer
token on the Graph call, the message, the id of `request-id`, one token for several sends and the
mapping of the errors. No test reaches the network.

`test/live.test.ts` sends one real message through Graph when these are all set, and is skipped
otherwise:

```sh
EMAIL_AZURE_TENANT_ID=<directory (tenant) id> \
EMAIL_AZURE_CLIENT_ID=<application (client) id> \
EMAIL_AZURE_CLIENT_SECRET=<client secret> \
EMAIL_AZURE_FROM=<a mailbox of the tenant> \
EMAIL_AZURE_TEST_TO=<the recipient> \
npx vitest run test/live.test.ts
```

Run it in `workspaces/azure`. It reads the connection from the environment (`EMAIL_AZURE_CONFIG`),
sends `leyyo email-azure live test <ISO time>` with a short HTML body and a small text file, and
checks that a `messageId` came back. It prints neither the secret nor the addresses.
