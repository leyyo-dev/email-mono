import './guard.ts';

export { EMAIL_SMTP_CONFIG, EmailSmtpConfig, type EmailSmtpOptions } from './config/smtp.config.ts';
export {
  EmailSmtp,
  EmailSmtpSetup,
  type EmailSmtpNative,
  type EmailSmtpTransport,
} from './smtp.ts';
// The only nodemailer of the process; applications import it from here.
export { default as nodemailer } from 'nodemailer';
