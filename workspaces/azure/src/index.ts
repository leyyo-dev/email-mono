import './guard.ts';

export {
  EMAIL_AZURE_CONFIG,
  EMAIL_AZURE_GRAPH_URL,
  EMAIL_AZURE_LOGIN_URL,
  EMAIL_AZURE_MAX_ATTACHMENT_BYTES,
  EMAIL_AZURE_SCOPE,
  EmailAzureConfig,
  type EmailAzureOptions,
} from './config/azure.config.ts';
export { EmailAzure, EmailAzureSetup } from './azure.ts';
