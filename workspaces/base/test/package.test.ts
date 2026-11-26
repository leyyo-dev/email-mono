import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';

describe('package', () => {
  test('[email-t91] loads', async () => {
    const email = await import('@leyyo/email');
    assert.equal(typeof email.EmailBase, 'function');
  });

  test('[email-t92] loads its testing entry', async () => {
    const testing = await import('@leyyo/email/testing');
    assert.equal(typeof testing.EmailMemory.create, 'function');
    assert.equal('emailSuite' in testing, false, 'the testing entry loads without Vitest');
    const suite = await import('@leyyo/email/testing/suite');
    assert.equal(typeof suite.emailSuite, 'function');
  });
});
