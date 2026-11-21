import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/email-cloudflare', () => import('@leyyo/email-cloudflare'));
