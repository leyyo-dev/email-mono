import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/email-gmail', () => import('@leyyo/email-gmail'));
