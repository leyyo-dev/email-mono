import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/email-sendgrid', () => import('@leyyo/email-sendgrid'));
