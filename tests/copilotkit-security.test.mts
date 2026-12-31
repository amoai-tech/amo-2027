import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const route = readFileSync(
  new URL('../src/app/api/copilotkit/[[...slug]]/route.ts', import.meta.url),
  'utf8',
);

test('CopilotKit runtime requires the verified Supabase session', () => {
  assert.match(route, /getVerifiedSession\(\)/);
  assert.match(route, /if \(!session\) return unauthorized\(\)/);
  assert.match(route, /status: 401/);
  assert.match(route, /cache-control.*no-store/);
  assert.doesNotMatch(route, /guardManagedChat/);
  assert.doesNotMatch(route, /status: 503/);
});

test('every CopilotKit request gets its own identity-scoped runtime', () => {
  assert.match(route, /createRuntimeForSession\(session\)/);
  assert.match(route, /createStrategyRequestContext\(\{ user \}\)/);
  assert.match(route, /createLocalAgents\(\{[\s\S]*resourceId: session\.user\.id/);
  assert.match(route, /identifyUser: \(\) => \(\{[\s\S]*id: user\.id/);
  assert.doesNotMatch(route, /demo-user|Demo User/);
});
