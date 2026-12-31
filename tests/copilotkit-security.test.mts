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

test('CopilotKit runtime fails closed on paid inference before building agents', () => {
  assert.match(route, /paidInferenceGate\(session\.user\.id\)/);
  assert.match(route, /if \(gate\) return gate/);
  assert.ok(
    route.indexOf('paidInferenceGate(session.user.id)') <
      route.indexOf('createRuntimeForSession(session)'),
    'the paid-inference gate must run before runtime/agent construction',
  );

  const gate = readFileSync(
    new URL('../src/lib/copilotkit-runtime-gate.ts', import.meta.url),
    'utf8',
  );
  assert.match(gate, /AMO_ENABLE_PAID_INFERENCE/);
  assert.match(gate, /AMO_PAID_INFERENCE_RATE_LIMIT_PER_MINUTE/);
  assert.match(gate, /status: 503/);
  assert.match(gate, /status: 429/);
});

test('every CopilotKit request gets its own identity-scoped runtime', () => {
  assert.match(route, /createRuntimeForSession\(session\)/);
  assert.match(route, /createStrategyRequestContext\(\{ user \}\)/);
  assert.match(route, /createLocalAgents\(\{[\s\S]*resourceId: session\.user\.id/);
  assert.match(route, /identifyUser: \(\) => \(\{[\s\S]*id: user\.id/);
  assert.doesNotMatch(route, /demo-user|Demo User/);
});
