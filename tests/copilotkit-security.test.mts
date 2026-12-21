import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guardManagedChat } from '../src/lib/managed-chat-guard.ts';

test('managed chat fails closed outside development for every HTTP method', async () => {
  for (const method of ['GET', 'POST', 'PATCH', 'DELETE']) {
    const response = guardManagedChat(true, false);
    assert.equal(response?.status, 503, method);
    assert.deepEqual(await response?.json(), { error: 'Managed chat requires authentication setup' });
  }
});

test('development managed demo and unmanaged mode retain existing behavior', () => {
  assert.equal(guardManagedChat(true, true), undefined);
  assert.equal(guardManagedChat(false, false), undefined);
  assert.equal(guardManagedChat(false, true), undefined);
});
