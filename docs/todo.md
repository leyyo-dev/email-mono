# Todo

## Mail (user, 2026-11-15)

- [1][low] Add mail classes like Laravel's Mailables: a class per mail (`OrderShippedMail`) with
  its recipients, subject, body from a template of leyyo/template-mono (HTML and text) and its
  attachments; sent through the provider of the area (`workspaces.md`), or put on a queue
  (leyyo/queue-mono) and sent later; a preview of the rendered mail in development.

## Future providers (2026-11-21)

Clouds that send e-mail but have no public HTTP API to send it; SMTP (`@leyyo/email-smtp`) reaches
those with an SMTP host. Each becomes a driver once its cloud publishes a send API.

- [2][np] Add a Huawei Cloud driver once KooMessage has a public e-mail send API. Today: KooMessage
  e-mail is sent from its console or by SMTP (`sg-smtp.koomessage.7k2k1.cn`, 465 SSL or 587
  STARTTLS, an account from KooMessage's staff; the smtp README); its APIs (`huaweicloud-sdk-go-v3`
  `services/koomessage`: `aim`, `aim-sa`, `sms`, `vms`) send no e-mail, and Simple Message
  Notification (SMN) only mails a topic's subscribers. Checked 2026-11-21 (`docs/design.md`
  decision 21).
- [3][np] Add an IBM Cloud driver once IBM has a send API of its own. Today: IBM Cloud's Email
  Delivery is SendGrid's service sold through IBM's catalog (SMTP or SendGrid's API with the
  credentials IBM provisions), so `@leyyo/email-sendgrid` or SMTP already sends through it; IBM has
  no API of its own.
- [4][np] Add a DigitalOcean driver once DigitalOcean offers an e-mail service. Today: none;
  DigitalOcean points to third-party senders (SendGrid, Postmark, Mailgun: drivers here), and
  outbound SMTP (port 25) is blocked on new Droplets.
- [5][np] Add a Hetzner driver once Hetzner offers a transactional e-mail service. Today: only the
  mailboxes of its web hosting (konsoleH), reached by SMTP; no send API.
- [6][np] Add an OVHcloud driver once OVHcloud publishes a send API. Today: its mail products
  (MX Plan, Email Pro, Exchange, the e-mail scripts of web hosting) send by SMTP; the OVHcloud API
  manages them but sends no message.
- [7][np] Add an Akamai (Linode) driver once Akamai offers an e-mail service. Today: none; SMTP
  ports are closed on new Linodes until support opens them, and Akamai points to third-party
  senders.

## Accounts (2026-11-22)

- [8][acc] Run the live tests on real accounts (`EMAIL_{DRIVER}_*` and the test recipient of each
  README): every driver moved off its SDK (Tencent, ACS, Alibaba on `@leyyo/http-signers`) and
  every driver on `@leyyo/cloud-*` (SES and Yandex, Azure Graph and ACS with Entra ID, Gmail with
  domain-wide delegation and `subject`) has run only against fakes.
