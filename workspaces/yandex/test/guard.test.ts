import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/email-yandex', () => import('@leyyo/email-yandex'));
