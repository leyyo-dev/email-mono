import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/email-mailgun', () => import('@leyyo/email-mailgun'));
