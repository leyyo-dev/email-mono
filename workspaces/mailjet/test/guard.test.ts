import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/email-mailjet', () => import('@leyyo/email-mailjet'));
