import './leyyo/guard.ts';

export { EMAIL_SMTP_CONFIG, EmailSmtpConfig, type EmailSmtpOptions } from './config/smtp.config.ts';
export {
  EmailSmtp,
  EmailSmtpSetup,
  type EmailSmtpNative,
  type EmailSmtpTransport,
} from './smtp.ts';
