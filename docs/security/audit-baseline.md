# AMO 2027 — Security audit baseline (2026-12-22)

Fresh `npm audit` registry snapshot (2026-12-22 ~22:10 UTC; not the stale PR comment counts); affected-package counts, not unique advisories.

| Target | Total | Critical | High | Moderate | Low | Unique high advisories |
| --- | --: | --: | --: | --: | --: | --: |
| `main` full | 57 | 2 | 38 | 8 | 9 | 17 |
| `main` `--omit=dev` | 56 | 1 | 38 | 8 | 9 | 17 |
| PR #4 head (post-review-fixes) full/prod | 57 | 0 | 39 | 8 | 10 | 18 |
| Mastra preflight (`635d477`) full/prod | 46 | 0 | 29 | 11 | 6 | 16 |

- Critical `shell-quote@1.9.0` (`GHSA-pqg4-j6r4-53mv`) is fixed by PR #4's `shell-quote@1.12.0` override; both `mastra` CLI and `concurrently` paths are patched. Verify with `npm explain shell-quote`.
- High findings remain. Roots include `zod` (<4.6.6; root fixed by AMO-35 4.6.7; nested v3 copies remain), `undici`, `@modelcontextprotocol/sdk`, `@graphql-tools/utils`, `parse5`, `dompurify`, `compression`/`serve`, `@fastify/busboy`, `graphql-scalars`, AI SDK/Mastra chains.
- CI: production critical is a hard gate (`npm audit --omit=dev --audit-level=critical`); baseline-vs-head delta compares package severity and per-package advisory identities (`via[].source`/`url`), fails on new or upgraded high/critical advisories, and fails closed when `--require-baseline` is set but the base report is unreadable. Regression tests are in `tests/audit-delta.test.mts` (the helper is excluded from Codacy because it reads trusted local report paths). Artifacts uploaded; no `npm audit fix --force`; targeted overrides only.
- Production gate: no unresolved **exploitable** critical/high. Every remaining high needs advisory ID, dependency path, reachability evidence, owner and expiry in this file before release.
- TODO before AMO-32/26: reachability triage after AMO-35; fix reachable highs; record non-reachable exceptions with evidence. Do not treat this baseline as a clean audit.
