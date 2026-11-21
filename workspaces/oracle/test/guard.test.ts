import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/email-oracle', () => import('@leyyo/email-oracle'));
