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

| Folder                 | Package                  | What it has                                                                                                          |
| ---------------------- | ------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| `workspaces/base`      | `@leyyo/email`           | `EmailBase`, the setup, pool, host, message checks, errors, metrics; `EmailMemory` and `emailSuite` under `/testing` |
| `workspaces/smtp`      | `@leyyo/email-smtp`      | `EmailSmtp`: any SMTP server or relay, on nodemailer (pooled, STARTTLS or implicit TLS)                              |
| `workspaces/resend`    | `@leyyo/email-resend`    | `EmailResend`: Resend's `POST /emails` through `HttpClient` of `@leyyo/http`, no SDK                                 |
| `workspaces/sendgrid`  | `@leyyo/email-sendgrid`  | `EmailSendgrid`: SendGrid's `POST /v3/mail/send` through `HttpClient`, no SDK                                        |
| `workspaces/postmark`  | `@leyyo/email-postmark`  | `EmailPostmark`: Postmark's `POST /email` through `HttpClient`, no SDK                                               |
| `workspaces/mailgun`   | `@leyyo/email-mailgun`   | `EmailMailgun`: Mailgun's `POST /v3/{domain}/messages` (multipart) through `HttpClient`, no SDK; US or EU            |
| `workspaces/brevo`     | `@leyyo/email-brevo`     | `EmailBrevo`: Brevo's `POST /v3/smtp/email` through `HttpClient`, no SDK                                             |
| `workspaces/mailjet`   | `@leyyo/email-mailjet`   | `EmailMailjet`: Mailjet's Send API v3.1 (`POST /v3.1/send`) through `HttpClient`, no SDK                             |
| `workspaces/sparkpost` | `@leyyo/email-sparkpost` | `EmailSparkpost`: SparkPost's `POST /api/v1/transmissions` through `HttpClient`, no SDK; US or EU                    |
| `workspaces/mailtrap`  | `@leyyo/email-mailtrap`  | `EmailMailtrap`: Mailtrap's `POST /api/send`, or its sandbox inbox, through `HttpClient`, no SDK                     |
| `workspaces/ses`       | `@leyyo/email-ses`       | `EmailSes`: Amazon SES `SendEmail` of its API v2 through `@aws-sdk/client-sesv2` (SigV4 signing)                     |
| `workspaces/azure`     | `@leyyo/email-azure`     | `EmailAzure`: Microsoft 365 through `sendMail` of Microsoft Graph, an Entra ID application token, no SDK             |

The decisions of each driver are in `docs/design.md`.

## Commands

- `npm run check`: types, lint, format, unused code (knip) and tests; it must pass before a commit.
- `npm run fix`: formats and fixes what lint can.
- `leyyo commit "<message>"`, `leyyo publish`: the global leyyo CLI (`npm i -g @leyyo/cli-runner`).
- `leyyo generate <kind> <Name>` (`leyyo g`): new files of the leyyo kinds; `leyyo generate help`.
