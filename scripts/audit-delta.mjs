// Compare npm audit JSON (auditReportVersion 2) reports for baseline vs head.
// Usage: node scripts/audit-delta.mjs <base.json> <head.json> [--fail-on high]
import { readFileSync } from "node:fs";

const [basePath, headPath, ...flags] = process.argv.slice(2);
const failOn = flags.includes("--fail-on")
  ? flags[flags.indexOf("--fail-on") + 1]
  : "high";
const rank = { info: 0, low: 1, moderate: 2, high: 3, critical: 4 };
const minRank = rank[failOn];
const read = (p) => {
  try { return JSON.parse(readFileSync(p, "utf8")); }
  catch { return null; }
};
const base = read(basePath);
const head = read(headPath);
if (!head?.vulnerabilities) {
  console.error(`audit-delta: no readable head report at ${headPath}`);
  process.exit(2);
}
const summarize = (r) => {
  if (!r?.vulnerabilities) return null;
  const pkgs = {};
  for (const [name, v] of Object.entries(r.vulnerabilities)) pkgs[name] = v.severity;
  const counts = { critical: 0, high: 0, moderate: 0, low: 0, info: 0, total: 0 };
  for (const sev of Object.values(pkgs)) { counts[sev] = (counts[sev] ?? 0) + 1; counts.total++; }
  return { pkgs, counts };
};
const h = summarize(head);
const b = summarize(base);
const regressions = [];
if (b) {
  for (const [name, sev] of Object.entries(h.pkgs)) {
    const before = b.pkgs[name];
    if (rank[sev] >= minRank && (before === undefined || rank[before] < minRank)) {
      regressions.push(`${name}: ${before ?? "absent"} -> ${sev}`);
    }
  }
}
const resolved = b ? Object.keys(b.pkgs).filter((n) => !(n in h.pkgs)) : [];
const report = {
  failOn,
  base: b?.counts ?? null,
  head: h.counts,
  baselineAvailable: Boolean(b),
  regressions,
  resolved,
};
console.log(JSON.stringify(report, null, 2));
if (!b) console.log("audit-delta: no baseline report; baseline comparison skipped (hard audit gate still applies)");
if (regressions.length) process.exit(1);
