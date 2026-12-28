import './leyyo/guard.ts';
import './literals.ts';

export {
  EMAIL_CALL_TIMEOUT_MS,
  EMAIL_DEFAULT_NAME,
  EmailBase,
  type EmailBaseLeyyo,
  type EmailErrorClass,
  type EmailToldRecipients,
  type EmailOptions,
  type EmailSettings,
  type EmailTransport,
} from './base.ts';
export { EMAIL_CONFIG, EmailConfig } from './config/email.config.ts';
export { EmailConnectionScopeItems, type EmailConnectionScope } from './email-connection-scope.ts';
export { EmailAuthenticationError } from './email-authentication.error.ts';
export { EmailInvalidError } from './email-invalid.error.ts';
export { EmailProviderError } from './email-provider.error.ts';
export { EmailQuotaError } from './email-quota.error.ts';
export { EmailRejectedError } from './email-rejected.error.ts';
export { EmailTimeoutError } from './email-timeout.error.ts';
export { EmailUnavailableError } from './email-unavailable.error.ts';
export { EmailUncertainSendError } from './email-uncertain-send.error.ts';
export type {
  EmailAddress,
  EmailAttachment,
  EmailMessage,
  EmailRecipient,
  EmailSent,
  EmailTemplate,
  WireAddress,
  WireAttachment,
  WireContentEmail,
  WireEmail,
  WireTemplate,
  WireTemplateEmail,
} from './message.ts';
export { EmailHost } from './host.ts';
export type { EmailHook } from './hooks.ts';
export { InjectEmail } from './inject.ts';
export { emailMetrics, type EmailMetrics, type EmailOutcome } from './metrics.ts';
export { emails, type EmailBaseClass, type EmailPool } from './pool.ts';
export { sendOutcome, type SendOutcome } from './send-outcome.ts';
export { EmailSetup, type EmailFactory, type EmailSetupLeyyo } from './setup.ts';
