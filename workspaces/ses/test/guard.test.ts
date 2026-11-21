import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/email-ses', () => import('@leyyo/email-ses'));
