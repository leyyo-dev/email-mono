import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/email-tencent', () => import('@leyyo/email-tencent'));
