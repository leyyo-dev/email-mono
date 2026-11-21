import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/email-scaleway', () => import('@leyyo/email-scaleway'));
