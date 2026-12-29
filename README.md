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

░█████████████  ░███████ ░████████  ░███████
░██   ░██   ░██░██    ░██░██    ░██░██    ░██
░██   ░██   ░██░██    ░██░██    ░██░██    ░██
░██   ░██   ░██░██    ░██░██    ░██░██    ░██
░██   ░██   ░██ ░███████ ░██    ░██ ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

_Common interfaces and providers for sending email._

# @leyyo/email-mono

E-mail senders of the Leyyo platform for Node.js: SMTP and the HTTP APIs of e-mail providers, as named connections in the DI layer

Workspaces (each versions on its own):

| Workspace                                                                             | Package                                                                            | What it has                                                                                                                                             | Templates                                                       |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| [base](https://github.com/leyyo-dev/email-mono/tree/main/workspaces/base)             | [`@leyyo/email`](https://www.npmjs.com/package/@leyyo/email)                       | `EmailBase`, the setup, pool, host, message checks, errors, metrics, `EmailConfig` (`EMAIL_EAGER`); `EmailMemory` under `/testing`                      | (the message field `template`)                                  |
| [testing](https://github.com/leyyo-dev/email-mono/tree/main/workspaces/testing)       | [`@leyyo/email-testing`](https://www.npmjs.com/package/@leyyo/email-testing)       | `emailSuite`, the behaviour every driver must have, on Vitest; a dev dependency of tests only                                                           |                                                                 |
| [mail](https://github.com/leyyo-dev/email-mono/tree/main/workspaces/mail)             | [`@leyyo/email-mail`](https://www.npmjs.com/package/@leyyo/email-mail)             | `Mail` and `mailer`: a class per mail, its bodies rendered from templates of `@leyyo/template`, sent, previewed, or queued through `/queue`             | rendered here, not at the provider                              |
| [smtp](https://github.com/leyyo-dev/email-mono/tree/main/workspaces/smtp)             | [`@leyyo/email-smtp`](https://www.npmjs.com/package/@leyyo/email-smtp)             | `EmailSmtp`: any SMTP server or relay, on nodemailer (pooled, STARTTLS or implicit TLS); nodemailer itself from `/sdk`                                  | refused                                                         |
| [resend](https://github.com/leyyo-dev/email-mono/tree/main/workspaces/resend)         | [`@leyyo/email-resend`](https://www.npmjs.com/package/@leyyo/email-resend)         | `EmailResend`: Resend's `POST /emails` through `HttpClient` of `@leyyo/http`, no SDK                                                                    | `template.id`, `variables`                                      |
| [sendgrid](https://github.com/leyyo-dev/email-mono/tree/main/workspaces/sendgrid)     | [`@leyyo/email-sendgrid`](https://www.npmjs.com/package/@leyyo/email-sendgrid)     | `EmailSendgrid`: SendGrid's `POST /v3/mail/send` through `HttpClient`, no SDK                                                                           | `template_id`, `dynamic_template_data`                          |
| [postmark](https://github.com/leyyo-dev/email-mono/tree/main/workspaces/postmark)     | [`@leyyo/email-postmark`](https://www.npmjs.com/package/@leyyo/email-postmark)     | `EmailPostmark`: Postmark's `POST /email` through `HttpClient`, no SDK                                                                                  | `withTemplate`: `TemplateId` / `TemplateAlias`, `TemplateModel` |
| [mailgun](https://github.com/leyyo-dev/email-mono/tree/main/workspaces/mailgun)       | [`@leyyo/email-mailgun`](https://www.npmjs.com/package/@leyyo/email-mailgun)       | `EmailMailgun`: Mailgun's `POST /v3/{domain}/messages` (multipart) through `HttpClient`, no SDK; US or EU                                               | `template`, `t:variables`                                       |
| [brevo](https://github.com/leyyo-dev/email-mono/tree/main/workspaces/brevo)           | [`@leyyo/email-brevo`](https://www.npmjs.com/package/@leyyo/email-brevo)           | `EmailBrevo`: Brevo's `POST /v3/smtp/email` through `HttpClient`, no SDK                                                                                | `templateId` (number), `params`                                 |
| [mailjet](https://github.com/leyyo-dev/email-mono/tree/main/workspaces/mailjet)       | [`@leyyo/email-mailjet`](https://www.npmjs.com/package/@leyyo/email-mailjet)       | `EmailMailjet`: Mailjet's Send API v3.1 (`POST /v3.1/send`) through `HttpClient`, no SDK                                                                | `TemplateID` (number), `Variables`                              |
| [sparkpost](https://github.com/leyyo-dev/email-mono/tree/main/workspaces/sparkpost)   | [`@leyyo/email-sparkpost`](https://www.npmjs.com/package/@leyyo/email-sparkpost)   | `EmailSparkpost`: SparkPost's `POST /api/v1/transmissions` through `HttpClient`, no SDK; US or EU                                                       | `template_id`, `substitution_data`                              |
| [mailtrap](https://github.com/leyyo-dev/email-mono/tree/main/workspaces/mailtrap)     | [`@leyyo/email-mailtrap`](https://www.npmjs.com/package/@leyyo/email-mailtrap)     | `EmailMailtrap`: Mailtrap's `POST /api/send`, or its sandbox inbox, through `HttpClient`, no SDK                                                        | `template_uuid`, `template_variables`                           |
| [ses](https://github.com/leyyo-dev/email-mono/tree/main/workspaces/ses)               | [`@leyyo/email-ses`](https://www.npmjs.com/package/@leyyo/email-ses)               | `EmailSes`: Amazon SES `SendEmail` of its API v2 through `@aws-sdk/client-sesv2` (SigV4 signing)                                                        | `Template`: `TemplateName` / `TemplateArn`, `TemplateData`      |
| [azure](https://github.com/leyyo-dev/email-mono/tree/main/workspaces/azure)           | [`@leyyo/email-azure`](https://www.npmjs.com/package/@leyyo/email-azure)           | `EmailAzure`: Microsoft 365 through `sendMail` of Microsoft Graph, an Entra ID application token, no SDK                                                | refused                                                         |
| [yandex](https://github.com/leyyo-dev/email-mono/tree/main/workspaces/yandex)         | [`@leyyo/email-yandex`](https://www.npmjs.com/package/@leyyo/email-yandex)         | `EmailYandex`: Yandex Cloud Postbox, its SES v2 compatible API, through `EmailSes` and the AWS SDK                                                      | refused (no stored templates)                                   |
| [gmail](https://github.com/leyyo-dev/email-mono/tree/main/workspaces/gmail)           | [`@leyyo/email-gmail`](https://www.npmjs.com/package/@leyyo/email-gmail)           | `EmailGmail`: Google Workspace through `messages.send` of the Gmail API, a service account with domain-wide delegation, no SDK                          | refused                                                         |
| [alibaba](https://github.com/leyyo-dev/email-mono/tree/main/workspaces/alibaba)       | [`@leyyo/email-alibaba`](https://www.npmjs.com/package/@leyyo/email-alibaba)       | `EmailAlibaba`: Alibaba Cloud DirectMail `SingleSendMail`, signature V3 (ACS3) by `@leyyo/http-signers`, through `HttpClient`, no SDK                   | `Template`: `TemplateId`, `TemplateData`                        |
| [tencent](https://github.com/leyyo-dev/email-mono/tree/main/workspaces/tencent)       | [`@leyyo/email-tencent`](https://www.npmjs.com/package/@leyyo/email-tencent)       | `EmailTencent`: Tencent Cloud SES `SendEmail`, TC3-HMAC-SHA256 by `@leyyo/http-signers`, through `HttpClient`, no SDK                                   | `Template`: `TemplateID` (number), `TemplateData`               |
| [acs](https://github.com/leyyo-dev/email-mono/tree/main/workspaces/acs)               | [`@leyyo/email-acs`](https://www.npmjs.com/package/@leyyo/email-acs)               | `EmailAcs`: Azure Communication Services Email `emails:send`, the access key (`@leyyo/http-signers`) or an Entra ID token, through `HttpClient`, no SDK | refused                                                         |
| [scaleway](https://github.com/leyyo-dev/email-mono/tree/main/workspaces/scaleway)     | [`@leyyo/email-scaleway`](https://www.npmjs.com/package/@leyyo/email-scaleway)     | `EmailScaleway`: Scaleway Transactional Email's REST API through `HttpClient`, no SDK                                                                   | refused                                                         |
| [cloudflare](https://github.com/leyyo-dev/email-mono/tree/main/workspaces/cloudflare) | [`@leyyo/email-cloudflare`](https://www.npmjs.com/package/@leyyo/email-cloudflare) | `EmailCloudflare`: Cloudflare Email Service `email/sending/send` with an API token, through `HttpClient`, no SDK                                        | refused                                                         |
| [oracle](https://github.com/leyyo-dev/email-mono/tree/main/workspaces/oracle)         | [`@leyyo/email-oracle`](https://www.npmjs.com/package/@leyyo/email-oracle)         | `EmailOracle`: Oracle Cloud (OCI) Email Delivery `SubmitRawEmail` through the OCI SDK (OCI request signing), MIME by nodemailer                         | refused                                                         |

A connection opens on its first send, not at start: its driver loads its library or SDK then
(nodemailer, the AWS SDK, the OCI SDK), and the health check of an optional connection answers
`UP` (`connection: 'idle'`) until then, while a required one (the default) is opened by its check,
so a server that is down reads `DOWN` before the first send. The start still checks the config of every connection. `eager` (`.configure(...)`),
`EMAIL_{DRIVER}_EAGER` or `EMAIL_EAGER` (for all, it wins) opens it at start instead, and the
memory connection of the tests opens at start unless `eager: false`; the README of
`@leyyo/email` has the details. An application that uses nodemailer itself imports it from
`@leyyo/email-smtp/sdk`, never from the main entry (email-t250).

Templates: the message's `template: { id, data }` (a template stored at the provider) and the
fields each driver sends it as; the drivers marked refused fail such a message with
`EmailInvalidError` (`field: 'template'`) before the call. The decisions of each driver are in
`docs/design.md`. Clouds reached only by SMTP (Huawei Cloud) are listed
in the README of `@leyyo/email-smtp`; the clouds without a send API are in `docs/todo.md` of leyyo/common-mono.

## Commands

- `npm run check`: types, lint, format, unused code (knip) and tests; it must pass before a commit.
- `npm run fix`: formats and fixes what lint can.
- `leyyo commit "<message>"`, `leyyo publish`: the global leyyo CLI (`npm i -g @leyyo/cli-runner`).
- `leyyo generate <kind> <Name>` (`leyyo g`): new files of the leyyo kinds; `leyyo generate help`.
