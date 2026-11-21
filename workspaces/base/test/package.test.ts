import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';

describe('[1.1] package', () => {
  test('[1.1.1] loads', async () => {
    const email = await import('@leyyo/email');
    assert.equal(typeof email.EmailBase, 'function');
  });

  test('[1.1.2] loads its testing entry', async () => {
    const testing = await import('@leyyo/email/testing');
    assert.equal(typeof testing.EmailMemory.create, 'function');
    assert.equal(typeof testing.emailSuite, 'function');
  });
});
