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

# @leyyo/email-mono

E-mail senders of the Leyyo platform for Node.js: SMTP and the HTTP APIs of e-mail providers, as named connections in the DI layer

Workspaces (each versions on its own):

| Folder                  | Package                   | What it has                                                                                                                                             | Templates                                                       |
| ----------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `workspaces/base`       | `@leyyo/email`            | `EmailBase`, the setup, pool, host, message checks, errors, metrics, `EmailConfig` (`EMAIL_EAGER`); `EmailMemory` under `/testing`                      | (the message field `template`)                                  |
| `workspaces/testing`    | `@leyyo/email-testing`    | `emailSuite`, the behaviour every driver must have, on Vitest; a dev dependency of tests only                                                           |                                                                 |
| `workspaces/mail`       | `@leyyo/email-mail`       | `Mail` and `mailer`: a class per mail, its bodies rendered from templates of `@leyyo/template`, sent, previewed, or queued through `/queue`             | rendered here, not at the provider                              |
| `workspaces/smtp`       | `@leyyo/email-smtp`       | `EmailSmtp`: any SMTP server or relay, on nodemailer (pooled, STARTTLS or implicit TLS); nodemailer itself from `/sdk`                                  | refused                                                         |
| `workspaces/resend`     | `@leyyo/email-resend`     | `EmailResend`: Resend's `POST /emails` through `HttpClient` of `@leyyo/http`, no SDK                                                                    | `template.id`, `variables`                                      |
| `workspaces/sendgrid`   | `@leyyo/email-sendgrid`   | `EmailSendgrid`: SendGrid's `POST /v3/mail/send` through `HttpClient`, no SDK                                                                           | `template_id`, `dynamic_template_data`                          |
| `workspaces/postmark`   | `@leyyo/email-postmark`   | `EmailPostmark`: Postmark's `POST /email` through `HttpClient`, no SDK                                                                                  | `withTemplate`: `TemplateId` / `TemplateAlias`, `TemplateModel` |
| `workspaces/mailgun`    | `@leyyo/email-mailgun`    | `EmailMailgun`: Mailgun's `POST /v3/{domain}/messages` (multipart) through `HttpClient`, no SDK; US or EU                                               | `template`, `t:variables`                                       |
| `workspaces/brevo`      | `@leyyo/email-brevo`      | `EmailBrevo`: Brevo's `POST /v3/smtp/email` through `HttpClient`, no SDK                                                                                | `templateId` (number), `params`                                 |
| `workspaces/mailjet`    | `@leyyo/email-mailjet`    | `EmailMailjet`: Mailjet's Send API v3.1 (`POST /v3.1/send`) through `HttpClient`, no SDK                                                                | `TemplateID` (number), `Variables`                              |
| `workspaces/sparkpost`  | `@leyyo/email-sparkpost`  | `EmailSparkpost`: SparkPost's `POST /api/v1/transmissions` through `HttpClient`, no SDK; US or EU                                                       | `template_id`, `substitution_data`                              |
| `workspaces/mailtrap`   | `@leyyo/email-mailtrap`   | `EmailMailtrap`: Mailtrap's `POST /api/send`, or its sandbox inbox, through `HttpClient`, no SDK                                                        | `template_uuid`, `template_variables`                           |
| `workspaces/ses`        | `@leyyo/email-ses`        | `EmailSes`: Amazon SES `SendEmail` of its API v2 through `@aws-sdk/client-sesv2` (SigV4 signing)                                                        | `Template`: `TemplateName` / `TemplateArn`, `TemplateData`      |
| `workspaces/azure`      | `@leyyo/email-azure`      | `EmailAzure`: Microsoft 365 through `sendMail` of Microsoft Graph, an Entra ID application token, no SDK                                                | refused                                                         |
| `workspaces/yandex`     | `@leyyo/email-yandex`     | `EmailYandex`: Yandex Cloud Postbox, its SES v2 compatible API, through `EmailSes` and the AWS SDK                                                      | refused (no stored templates)                                   |
| `workspaces/gmail`      | `@leyyo/email-gmail`      | `EmailGmail`: Google Workspace through `messages.send` of the Gmail API, a service account with domain-wide delegation, no SDK                          | refused                                                         |
| `workspaces/alibaba`    | `@leyyo/email-alibaba`    | `EmailAlibaba`: Alibaba Cloud DirectMail `SingleSendMail`, signature V3 (ACS3) by `@leyyo/http-signers`, through `HttpClient`, no SDK                   | `Template`: `TemplateId`, `TemplateData`                        |
| `workspaces/tencent`    | `@leyyo/email-tencent`    | `EmailTencent`: Tencent Cloud SES `SendEmail`, TC3-HMAC-SHA256 by `@leyyo/http-signers`, through `HttpClient`, no SDK                                   | `Template`: `TemplateID` (number), `TemplateData`               |
| `workspaces/acs`        | `@leyyo/email-acs`        | `EmailAcs`: Azure Communication Services Email `emails:send`, the access key (`@leyyo/http-signers`) or an Entra ID token, through `HttpClient`, no SDK | refused                                                         |
| `workspaces/scaleway`   | `@leyyo/email-scaleway`   | `EmailScaleway`: Scaleway Transactional Email's REST API through `HttpClient`, no SDK                                                                   | refused                                                         |
| `workspaces/cloudflare` | `@leyyo/email-cloudflare` | `EmailCloudflare`: Cloudflare Email Service `email/sending/send` with an API token, through `HttpClient`, no SDK                                        | refused                                                         |
| `workspaces/oracle`     | `@leyyo/email-oracle`     | `EmailOracle`: Oracle Cloud (OCI) Email Delivery `SubmitRawEmail` through the OCI SDK (OCI request signing), MIME by nodemailer                         | refused                                                         |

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
