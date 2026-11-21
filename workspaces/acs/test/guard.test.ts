import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/email-acs', () => import('@leyyo/email-acs'));
