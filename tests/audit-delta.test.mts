import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../scripts/audit-delta.mjs", import.meta.url));

type Advisory = { source: number; severity: string; name: string; title: string; url: string };
function report(packages: Record<string, { severity: string; advisories: Advisory[] }>) {
  return {
    auditReportVersion: 2,
    vulnerabilities: Object.fromEntries(
      Object.entries(packages).map(([name, pkg]) => [
        name,
        {
          name,
          severity: pkg.severity,
          via: pkg.advisories.map((a) => ({
            source: a.source,
            name: a.name,
            title: a.title,
            url: a.url,
            severity: a.severity,
          })),
          effects: [],
          range: "*",
          nodes: [`node_modules/${name}`],
          fixAvailable: false,
        },
      ]),
    ),
  };
}
function advisory(source: number, severity = "high"): Advisory {
  return {
    source,
    severity,
    name: "pkg",
    title: `advisory ${source}`,
    url: `https://github.com/advisories/GHSA-test-${source}`,
  };
}
function run(base: unknown, head: unknown, flags: string[] = []) {
  const dir = mkdtempSync(path.join(tmpdir(), "amo-audit-delta-"));
  try {
    const basePath = path.join(dir, "base.json");
    const headPath = path.join(dir, "head.json");
    writeFileSync(basePath, JSON.stringify(base));
    writeFileSync(headPath, JSON.stringify(head));
    return spawnSync(process.execPath, [script, basePath, headPath, ...flags], {
      encoding: "utf8",
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const baseHigh = report({ pkg: { severity: "high", advisories: [advisory(111)] } });

test("same high advisory is clean", () => {
  const result = run(baseHigh, baseHigh);
  assert.equal(result.status, 0);
  assert.deepEqual(JSON.parse(result.stdout).advisoryRegressions, []);
});

test("new advisory on an already-high package fails the gate", () => {
  const head = report({ pkg: { severity: "high", advisories: [advisory(111), advisory(222)] } });
  const result = run(baseHigh, head);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /source:222 new -> high/);
});

test("severity upgrade of the same advisory fails the gate", () => {
  const head = report({ pkg: { severity: "critical", advisories: [advisory(111, "critical")] } });
  const result = run(baseHigh, head);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /source:111 high -> critical/);
});

test("new high package fails the package gate", () => {
  const head = report({ pkg: { severity: "high", advisories: [advisory(111)] }, fresh: { severity: "high", advisories: [advisory(333)] } });
  const result = run(baseHigh, head);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /fresh: absent -> high/);
});

test("invalid --fail-on exits 2", () => {
  const result = run(baseHigh, baseHigh, ["--fail-on", "hgih"]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /invalid --fail-on/);
});

test("missing baseline fails when --require-baseline is set", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "amo-audit-missing-"));
  try {
    const headPath = path.join(dir, "head.json");
    writeFileSync(headPath, JSON.stringify(baseHigh));
    const result = spawnSync(
      process.execPath,
      [script, path.join(dir, "missing.json"), headPath, "--require-baseline"],
      { encoding: "utf8" },
    );
    assert.equal(result.status, 2);
    assert.match(result.stderr, /require-baseline/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
