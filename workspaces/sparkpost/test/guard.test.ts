import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/email-sparkpost', () => import('@leyyo/email-sparkpost'));
