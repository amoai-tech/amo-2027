# AMO 2027 — Security audit baseline (verified 2026-12-22)

This document supersedes the earlier same-day snapshots (55/57 affected packages). The comparison below was produced in **one time window** from the exact manifests of `main` and PR #4, using the same Node.js, npm, registry and audit configuration.

## Same-window audit comparison

- **Window:** `2026-12-22T22:56:21Z` → `2026-12-22T22:56:41Z`
- **Runtime:** Node.js `v24.22.3`, npm `11.19.1`
- **Registry / config:** `https://registry.npmjs.org/`, `audit=true` (default npm audit configuration)
- **Main:** `a72a68e102852db131ed0e9ffa7d258b5059dad7`
- **PR #4:** `41ba42bb21e15e59ff3917052bd06c5327a1720e` (the documentation commit after this audit changes no package manifest; verify with `git diff 41ba42b..HEAD -- package.json package-lock.json`)
- **Commands:** `npm audit --json` and `npm audit --omit=dev --json` in fresh directories containing only each commit's `package.json` and `package-lock.json`.

| Target | Affected packages | Critical | High | Moderate | Low | Unique advisories |
| --- | --: | --: | --: | --: | --: | --: |
| `main` full | 59 | 2 | 39 | 8 | 10 | 46 |
| `main` production (`--omit=dev`) | 58 | 1 | 39 | 8 | 10 | 46 |
| PR #4 full | 57 | 0 | 39 | 8 | 10 | 45 |
| PR #4 production (`--omit=dev`) | 57 | 0 | 39 | 8 | 10 | 45 |

**Reading the counts:** `59` and `two critical` describe **main full**, not PR #4. `59` is the number of *affected packages*, not unique advisories. PR #4 reports **57 affected packages and 0 critical** in both full and production-only audits. High/moderate/low counts are unchanged between main and PR #4.

## Critical findings — verified

There is **one unique critical advisory**, reported against **two affected packages on main full**:

- **Advisory:** source `1241332` / [`GHSA-pqg4-j6r4-53mv`](https://github.com/advisories/GHSA-pqg4-j6r4-53mv) — shell-quote `quote()` command injection via a line terminator in a token after a `{ comment }` token.
- **Vulnerable range:** `>=1.8.4 <1.11.0`; main installs `shell-quote@1.9.0`; PR #4 overrides to `shell-quote@1.12.0`.
- **Affected packages on main full (2):**
  - `concurrently@9.2.4` — root **devDependency**; its `shell-quote@1.9.0` is critical. `concurrently` has no separate critical advisory; it is flagged because its transitive dependency is critical.
  - `shell-quote@1.9.0` — **production** path via root dependency `mastra@1.1.0-alpha.3` → `shell-quote@1.9.0`; also reachable as a dev path via `concurrently@9.2.4`.
- **Main production-only audit (`--omit=dev`):** 1 critical affected package (`shell-quote` via `mastra`); 58 affected packages total.
- **PR #4:** 0 critical in full and production-only audits. The override removes both packages from the vulnerable set and resolves the single unique critical advisory.

**Conclusion:** PR #4 has **zero production-critical vulnerabilities**; the production-critical finding exists on current `main` and PR #4 is its remediation. No blocker was found for merging PR #4 on critical-dependency grounds. **Do not deploy current `main` without this fix.**

## Advisory-level comparison (main → PR #4)

- Unique advisories: **46 → 45**.
- Only advisory resolved: `1241332` (`GHSA-pqg4-j6r4-53mv`, critical).
- Only affected packages removed: full — `concurrently`, `shell-quote`; production — `shell-quote`.
- New advisories: **0**.
- Severity changes: **0**.
- The **18 high advisory IDs are identical** between main and PR #4 (same packages, same severity); high affected-package count remains 39, moderate 8, low 10.

## `audit-delta` verification on the fresh reports

| Check | Result |
| --- | --- |
| `main` full → PR #4 full, `--fail-on high --require-baseline` | exit `0`; `regressions: []`, `advisoryRegressions: []`; resolved `concurrently`, `shell-quote` |
| `main` production → PR #4 production | exit `0`; `regressions: []`, `advisoryRegressions: []`; resolved `shell-quote` |
| Reverse (`PR #4` → `main`) | exit `1`; `concurrently: absent -> critical`, `shell-quote: absent -> critical` |
| Missing baseline with `--require-baseline` | exit `2`; fails closed |
| Invalid `--fail-on hgih` | exit `2`; rejects value |
| Regression suite | `tests/audit-delta.test.mts` 6/6, including new advisory on already-high package and high→critical escalation |

## Remaining risk (unchanged by this PR)

- **39 high-severity affected packages / 18 unique high advisories** remain in both main and PR #4. These are not introduced by PR #4.
- Root areas include `undici`, `@modelcontextprotocol/sdk`, `@graphql-tools/utils`, `graphql-scalars`, `parse5`, `dompurify`, `compression`, `@fastify/busboy`, `es-toolkit`, and `zod` (nested copies; root Zod is scheduled for PR #8/AMO-35).
- Before production release: triage reachability of every high advisory, fix reachable ones with targeted compatible overrides/upgrades, and record non-reachable exceptions with advisory ID, dependency path, evidence, owner and expiry in this file. Do not treat this baseline as a clean audit.
- CI gates remain: production critical is a hard gate (`npm audit --omit=dev --audit-level=critical`); baseline-vs-head delta fails on new packages/advisories, new advisories on already-high packages, and high→critical escalations; missing baselines fail closed on PR runs.

## Reproduction

```bash
export PATH="$HOME/.nvm/versions/node/v24.22.3/bin:$PATH"
BASE=$(mktemp -d); PR4=$(mktemp -d)
git show a72a68e:package.json > "$BASE/package.json"
git show a72a68e:package-lock.json > "$BASE/package-lock.json"
git show 41ba42b:package.json > "$PR4/package.json"
git show 41ba42b:package-lock.json > "$PR4/package-lock.json"
(cd "$BASE" && npm audit --json > /tmp/main-full.json; npm audit --omit=dev --json > /tmp/main-prod.json) || true
(cd "$PR4" && npm audit --json > /tmp/pr4-full.json; npm audit --omit=dev --json > /tmp/pr4-prod.json) || true
(cd "$BASE" && npm ls shell-quote --all --package-lock-only)
(cd "$PR4" && npm ls shell-quote --all --package-lock-only --omit=dev)
node scripts/audit-delta.mjs /tmp/main-full.json /tmp/pr4-full.json --fail-on high --require-baseline
node scripts/audit-delta.mjs /tmp/main-prod.json /tmp/pr4-prod.json --fail-on high --require-baseline
```

## Appendix — 18 high advisory IDs (identical in main and PR #4)

| Advisory ID | Affected package(s) | Title |
| --- | --- | --- |
| 1114638 | undici | Undici has Unbounded Memory Consumption in WebSocket permessage-deflate Decompression |
| 1114640 | undici | Undici has Unhandled Exception in WebSocket Client Due to Invalid server_max_window_bits Validation |
| 1240982 | @fastify/busboy | @fastify/busboy vulnerable to Denial of Service via prototype-named multipart part header |
| 1241221 | compression | compression vulnerable to Denial of Service via memory leak on premature response close |
| 1241230 | @graphql-tools/utils | GraphQL Tools has prototype pollution in well-established utility function `mergeDeep` |
| 1242628 | @modelcontextprotocol/sdk | MCP TypeScript SDK: Experimental tasks were not tied to the session that created them |
| 1242649 | @modelcontextprotocol/sdk | MCP TypeScript SDK: One HTTP request within the default size limit could exhaust server memory during validation |
| 1242879 | @graphql-tools/utils | GraphQL Tools: Prototype pollution in mergeIncrementalResult via non-primitive path segments |
| 1243066 | zod | Zod can exhaust memory while validating oversized constrained collections |
| 1243476 | undici | undici vulnerable to TLS certificate validation bypass via dropped tls options in Agent |
| 1243479 | undici | undici vulnerable to Denial of Service via TLS 1.2 certificate-changing renegotiation |
| 1243488 | @modelcontextprotocol/sdk | MCP TypeScript SDK: HTTP server transports and handlers did not limit request body size or JSON-RPC batch length |
| 1243979 | graphql-scalars | graphql-scalars PhoneNumber scalar is vulnerable to regular expression denial of service |
| 1244534 | undici | undici WebSocket client vulnerable to denial of service via fragment count bypass |
| 1250728 | @modelcontextprotocol/sdk | MCP TypeScript SDK: OAuth client could send credentials to an authorization server chosen by the MCP server |
| 1251537 | dompurify | DOMPurify SAFE_FOR_TEMPLATES bypass: nested <form> makes a template expression reassemble when sanitized output is reparsed |
| 1253787 | parse5 | parse5: denial of service through incorrect low-surrogate pairing |
| 1254465 | es-toolkit | es-toolkit `compat` `template` compiles attacker-controlled options into executable source (three injection sites) |

---

*Verified by AMO Lead on 2026-12-22 against the exact lockfiles. Raw audit JSON for this window was captured in `/tmp/amo-audit-*.json` during the run; counts may change as the npm advisory database updates.*
