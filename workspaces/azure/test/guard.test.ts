import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/email-azure', () => import('@leyyo/email-azure'));
