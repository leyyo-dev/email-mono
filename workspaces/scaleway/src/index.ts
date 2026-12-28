import './leyyo/guard.ts';

export {
  EMAIL_SCALEWAY_BASE_URL,
  EMAIL_SCALEWAY_CONFIG,
  EMAIL_SCALEWAY_MAX_ATTACHMENT_BYTES,
  EMAIL_SCALEWAY_REGION,
  EmailScalewayConfig,
  type EmailScalewayOptions,
} from './config/scaleway.config.ts';
export { EmailScaleway, EmailScalewaySetup } from './scaleway.ts';
