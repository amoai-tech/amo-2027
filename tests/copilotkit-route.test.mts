import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";

const root = process.cwd();
const tsxBin = path.join(root, "node_modules", ".bin", "tsx");
const probe = path.join(root, "scripts", "copilotkit-route-probe.mts");

function runProbe(env: Record<string, string | undefined>) {
  const result = spawnSync(tsxBin, [probe], {
    cwd: root,
    env: { ...process.env, ...env },
    encoding: "utf8",
    timeout: 60_000,
  });
  assert.equal(result.status, 0, `probe failed: ${result.stderr}`);
  const line = result.stdout.split("\n").find((l) => l.startsWith("__PROBE__"));
  assert.ok(line, `missing probe output: ${result.stdout}`);
  return JSON.parse(line.slice("__PROBE__".length)) as Array<{
    method: string;
    status: number;
    cacheControl: string | null;
    body: string;
  }>;
}

for (const managed of [true, false]) {
  test(`route returns 401 for every unauthenticated HTTP method in production (managed=${managed})`, () => {
    const env: Record<string, string | undefined> = {
      NODE_ENV: "production",
      CPK_INTELLIGENCE_API_KEY: managed ? "probe-only-not-a-secret" : "",
    };
    const results = runProbe(env);
    assert.equal(results.length, 4);
    for (const result of results) {
      assert.equal(result.status, 401, result.method);
      assert.equal(result.cacheControl, "no-store", result.method);
      assert.deepEqual(JSON.parse(result.body), { error: "Authentication required" });
    }
  });
}
