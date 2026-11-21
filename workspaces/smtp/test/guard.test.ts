import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/email-smtp', () => import('@leyyo/email-smtp'));
