/**
 * nodemailer, the library of the SMTP driver, for applications that need it:
 * `import { nodemailer } from '@leyyo/email-smtp/sdk'`. Kept out of the main entry, so importing
 * the driver loads no nodemailer; the driver loads it when the connection opens.
 */
export { default as nodemailer } from 'nodemailer';
