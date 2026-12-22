// Compare npm audit JSON (auditReportVersion 2) reports for baseline vs head.
// Usage: node scripts/audit-delta.mjs <base.json> <head.json> [--fail-on high] [--require-baseline]
// Exit codes: 0 = clean, 1 = new package/advisory regression, 2 = invalid or missing input.
import { readFileSync } from "node:fs";

const [basePath, headPath, ...flags] = process.argv.slice(2);
if (!basePath || !headPath) {
  console.error(
    "audit-delta: usage: node scripts/audit-delta.mjs <base.json> <head.json> [--fail-on high] [--require-baseline]",
  );
  process.exit(2);
}

const rank = new Map([
  ["info", 0],
  ["low", 1],
  ["moderate", 2],
  ["high", 3],
  ["critical", 4],
]);
const failOnIndex = flags.indexOf("--fail-on");
const failOnArg = failOnIndex >= 0 ? flags[failOnIndex + 1] : "high";
const failOn = typeof failOnArg === "string" ? failOnArg.toLowerCase() : "";
if (!rank.has(failOn)) {
  console.error(
    `audit-delta: invalid --fail-on value ${JSON.stringify(failOnArg)}; use info|low|moderate|high|critical`,
  );
  process.exit(2);
}
const minRank = rank.get(failOn);
const requireBaseline = flags.includes("--require-baseline");

const rankOf = (severity) => rank.get(String(severity ?? "info").toLowerCase()) ?? 0;

function read(p) {
  try {
    return JSON.parse(readFileSync(p, "utf8"));
  } catch {
    return null;
  }
}

function advisoryKey(via) {
  if (!via || typeof via !== "object") return null;
  if (via.source !== undefined && via.source !== null) return `source:${via.source}`;
  if (via.url) return `url:${via.url}`;
  if (via.name && via.title) return `name:${via.name}:${via.title}`;
  return null;
}

function summarize(report) {
  if (!report?.vulnerabilities) return null;
  const pkgs = new Map();
  const counts = { critical: 0, high: 0, moderate: 0, low: 0, info: 0, total: 0 };
  for (const [name, vuln] of Object.entries(report.vulnerabilities)) {
    if (!vuln || typeof vuln !== "object") continue;
    const packageSeverity = String(vuln.severity ?? "info").toLowerCase();
    const advisories = new Map();
    for (const via of Array.isArray(vuln.via) ? vuln.via : []) {
      const key = advisoryKey(via);
      if (!key) continue;
      const severity = String(via.severity ?? packageSeverity).toLowerCase();
      const previous = advisories.get(key);
      if (previous === undefined || rankOf(severity) > rankOf(previous)) {
        advisories.set(key, severity);
      }
    }
    pkgs.set(name, { severity: packageSeverity, advisories });
    counts[packageSeverity] = (counts[packageSeverity] ?? 0) + 1;
    counts.total++;
  }
  return { pkgs, counts };
}

const head = read(headPath);
if (!head?.vulnerabilities) {
  console.error(`audit-delta: no readable head report at ${headPath}`);
  process.exit(2);
}
const base = read(basePath);
const headSummary = summarize(head);
const baseSummary = summarize(base);
const regressions = [];
const advisoryRegressions = [];

if (baseSummary) {
  for (const [name, pkg] of headSummary.pkgs) {
    const before = baseSummary.pkgs.get(name);
    const beforeRank = before ? rankOf(before.severity) : -1;
    if (rankOf(pkg.severity) >= minRank && beforeRank < minRank) {
      regressions.push(`${name}: ${before?.severity ?? "absent"} -> ${pkg.severity}`);
    }
    // Packages already at/above the threshold still need new-advisory detection.
    if (beforeRank >= minRank) {
      for (const [advisory, severity] of pkg.advisories) {
        if (rankOf(severity) < minRank) continue;
        const beforeSeverity = before.advisories.get(advisory);
        if (beforeSeverity === undefined || rankOf(beforeSeverity) < rankOf(severity)) {
          advisoryRegressions.push(
            `${name}: ${advisory} ${beforeSeverity ?? "new"} -> ${severity}`,
          );
        }
      }
    }
  }
}

const resolved = baseSummary
  ? [...baseSummary.pkgs.keys()].filter((name) => !headSummary.pkgs.has(name))
  : [];
const report = {
  failOn,
  base: baseSummary?.counts ?? null,
  head: headSummary.counts,
  baselineAvailable: Boolean(baseSummary),
  regressions,
  advisoryRegressions,
  resolved,
};

console.log(JSON.stringify(report, null, 2));

if (!baseSummary) {
  console.error(
    "audit-delta: no baseline report; baseline comparison skipped (hard audit gate still applies)",
  );
  if (requireBaseline) {
    console.error("audit-delta: --require-baseline was set but the baseline report is unreadable");
    process.exit(2);
  }
}
if (regressions.length || advisoryRegressions.length) process.exit(1);
