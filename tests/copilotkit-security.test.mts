import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guardManagedChat } from '../src/lib/managed-chat-guard.ts';

test('managed chat fails closed outside development regardless of managed key', async () => {
  for (const managed of [true, false]) {
    for (const method of ['GET', 'POST', 'PATCH', 'DELETE']) {
      const response = guardManagedChat(managed, false);
      assert.equal(response?.status, 503, `${method} managed=${managed}`);
      assert.deepEqual(await response?.json(), { error: 'Authentication required' });
      assert.equal(response?.headers.get('cache-control'), 'no-store');
    }
  }
});

test('development mode retains local demo behavior', () => {
  assert.equal(guardManagedChat(true, true), undefined);
  assert.equal(guardManagedChat(false, true), undefined);
});
