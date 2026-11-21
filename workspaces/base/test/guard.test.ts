import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/email', () => import('@leyyo/email'));
