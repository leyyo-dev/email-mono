import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/email-postmark', () => import('@leyyo/email-postmark'));
