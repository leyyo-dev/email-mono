# E-posta Sağlayıcıları ve Plugin Mimarisi

Bu doküman, eklenti (plugin) tabanlı mimarinizde kullanabileceğiniz popüler e-posta API'leri, düşük seviyeli SMTP taşıyıcıları ve bu servisler için standartlaştırılabilecek TypeScript interface tanımını içerir.

## 1. Popüler E-posta Sağlayıcıları ve Kütüphaneleri

### Global / Popüler Developer Email API'leri

- **Resend** (`resend`) — Modern geliştirici standardı, React Email entegrasyonu ile popüler API-first kütüphanesi.
- **SendGrid** (`@sendgrid/mail`) — Hem transactional hem marketing e-postaları için sektör standardı.
- **Postmark** (`postmark`) — Sadece transactional e-postalara odaklanan, ultra hızlı teslimat süresine sahip servis.
- **Mailgun** (`mailgun.js`) — Büyük ölçekli listeler, domain yönetimi ve inbound email parsing işlemleri için yaygın çözüm.
- **AWS SES** (`@aws-sdk/client-ses`) — Yüksek hacimli gönderimlerde en ekonomik olan Amazon çözümü.
- **Brevo** (`@getbrevo/brevo`) — E-posta, SMS ve WhatsApp çözümlerini tek API'de toplayan platform.
- **Mailtrap** (`mailtrap`) — E-posta test etme (sandbox) ve canlı gönderim API'si sunan servis.
- **Plunk** (`@plunk/node`) — Açık kaynaklı ve sade transactional e-posta API çözümü.
- **Sequenzy** (`sequenzy`) — SaaS odaklı transactional ve müşteri yaşam döngüsü e-posta SDK'sı.
- **Loops** (`@loops-so/sdk`) — SaaS ürünleri için modern transactional ve event-based e-posta kütüphanesi.

### Düşük Seviye (Low-Level) & Genel SMTP Driver'ları

- **Nodemailer** (`nodemailer`) — Node.js ekosisteminin en köklü ve standart SMTP taşıyıcısı. Özel veya kurumsal sunucular için.
- **EmailJS** (`emailjs`) — Saf JavaScript / TypeScript ile yazılmış, bağımlılığı az alternatif SMTP client.

### Alternatif / Self-Hosted Çözümler

- **Mailchimp Transactional / Mandrill** (`@mailchimp/mailchimp_transactional`) — Mailchimp ekosisteminin transactional bacağı.
- **Listmonk** (API Client) — Kendi sunucunda host edilen açık kaynaklı e-posta bülten ve haberleşme yazılımı.
- **Postal** — Kendi sunucunuza kurabileceğiniz açık kaynaklı SendGrid/Mailgun alternatifi e-posta sunucusu.

---

## 2. Eklenti (Plugin) İçin Standardize Email Interface

Eklenti tabanlı sisteminizde tüm e-posta plugin'lerinin uyması gereken temel kontrat tanımı:

```typescript
export type EmailAddress = string;

export interface EmailPerson {
  email: EmailAddress;
  name?: string;
}
export type EmailPersonAny = EmailPerson | EmailAddress;
export type EmailPersonMore = EmailPersonAny | EmailPersonAny[];

export interface EmailAttachment {
  filename: string;
  content: Buffer | string;
  contentType?: string;
  path?: string;
}

export interface IEmailOptions {
  /** Alıcının e-posta adresi (tekli veya çoklu) */
  to: EmailPersonMore;

  /** Gönderen bilgisi ("Gönderen Adı <ornek@domain.com>") */
  from: EmailPersonAny;

  /** E-posta konusu */
  subject: string;

  /** Düz metin (Plain text) içeriği */
  text?: string;

  /** HTML içeriği */
  html?: string;

  /** Yanıtlama adresi */
  replyTo?: EmailPersonAny;

  /** CC (Karbon Kopya) */
  cc?: EmailPersonMore;

  /** BCC (Gizli Karbon Kopya) */
  bcc?: EmailPersonMore;

  /** Dosya ekleri */
  attachments?: EmailAttachment[];

  /** İsteğe bağlı etiketler/kategoriler */
  tags?: string[];

  /** İsteğe bağlı metadata bilgileri */
  metadata?: Record<string, any>;
}

export interface IEmailSendResult {
  /** Sağlayıcı tarafındaki benzersiz mesaj ID'si */
  messageId: string;

  /** Gönderim durumu */
  status: 'sent' | 'queued' | 'failed';

  /** Sağlayıcıdan dönen ham yanıt */
  rawResponse?: any;
}

export interface IEmailProvider {
  /** Sağlayıcının benzersiz adı (örn: "resend", "sendgrid", "smtp") */
  readonly name: string;

  /**
   * Tekil E-posta Gönderimi
   */
  send(options: IEmailOptions): Promise<IEmailSendResult>;

  /**
   * Toplu E-posta Gönderimi (Opsiyonel)
   */
  sendBatch?(options: IEmailOptions[]): Promise<IEmailSendResult[]>;

  /**
   * Webhook Dinleyicisi (Delivered, Bounced, Opened, Clicked takibi için)
   */
  handleWebhook?(payload: any): {
    event: 'delivered' | 'bounced' | 'opened' | 'clicked' | 'complained';
    messageId: string;
    recipient: string;
    timestamp: Date;
  };
}
```
