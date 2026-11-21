import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/email-brevo', () => import('@leyyo/email-brevo'));
