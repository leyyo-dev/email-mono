import { guardSuite } from '@leyyo/test/vitest';

guardSuite(1, '@leyyo/email-testing', () => import('@leyyo/email-testing'));
