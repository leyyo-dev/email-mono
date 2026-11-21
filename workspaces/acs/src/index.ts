import './guard.ts';

export {
  EMAIL_ACS_API_VERSION,
  EMAIL_ACS_CONFIG,
  EMAIL_ACS_LOGIN_URL,
  EMAIL_ACS_MAX_ATTACHMENT_BYTES,
  EMAIL_ACS_MAX_RECIPIENTS,
  EMAIL_ACS_SCOPE,
  EmailAcsConfig,
  type EmailAcsOptions,
} from './config/acs.config.ts';
export { EmailAcs, EmailAcsSetup, type EmailAcsNative } from './acs.ts';
