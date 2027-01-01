# Authentication — Supabase Auth for AMO 2027 (AMO-38)

Status: **MVP implemented and locally verified** (native Supabase Auth with
`@supabase/ssr`, Next.js 16 Proxy, email + password only). Hosted/preview
provisioning is **not** done by AMO-38: no Vercel env vars were added, no
remote Supabase project was linked or modified, and nothing was deployed.
Social/OAuth, guest access, MFA and account provisioning/invites are deferred.

## 1. Versions

| Package | Version | Why |
| --- | --- | --- |
| `@supabase/ssr` | `0.12.7` (exact) | Cookie-based browser/server clients, `getClaims`, PKCE, `setAll(cookies, headers)` cache headers |
| `@supabase/supabase-js` | `2.121.0` (exact) | Auth client behind `@supabase/ssr`; current npm release verified at install time |

`package.json` pins both without a caret and `package-lock.json` is committed.
`npm audit` before/after this change is unchanged: 44 advisories (30 high,
0 critical), no delta regressions.

`npm run verify:auth:local` additionally reads the **local** secret key from
the environment for synthetic-user cleanup and (optionally) `generateLink`. The
only exception in application code is the server-only AI budget admin module
`src/lib/ai-inference/budget-admin.ts`, which reads
`SUPABASE_SERVICE_ROLE_KEY` solely for the two server-only budget RPCs. A unit
test (`tests/auth-boundaries.test.mts`) fails if any other `src/` file
references a secret/service-role key or if the budget admin module is imported
anywhere except the CopilotKit route handler.

## 2. Files

| Path | Purpose |
| --- | --- |
| `src/lib/supabase/config.ts` | Public env reader (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`) and "configured?" check |
| `src/lib/supabase/client.ts` | Browser client (`createBrowserClient`, publishable key only, `"use client"`) |
| `src/lib/supabase/server.ts` | Per-request server client (`createServerClient` + `next/headers` cookies) |
| `src/lib/supabase/proxy.ts` | `updateSession`: `getClaims()` refresh, `/app` + `/wizard` gate, safe redirects, cookie/cache-header propagation |
| `src/proxy.ts` | Next.js 16 Proxy entry point + matcher (excludes `_next/static`, `_next/image`, static assets) |
| `src/lib/auth/require-user.ts` | `getVerifiedSession()` / `getVerifiedUser()` / `requireUser()`: `getClaims()` then `getUser()` confirmation; `getRecoverySession()` requires a recovery/OTP `amr` claim |
| `src/lib/auth/redirect.ts` | Safe `next` allowlist, `/auth?next=...`, error/notice path builders |
| `src/lib/auth/session.ts` | `userFromClaims()` (exp/nbf/anonymous checks), `hasRecoveryOrOtpAmr()`, `isProtectedPathname()` (normalised) |
| `src/lib/auth/errors.ts` | `mapSignInError()`: `rate_limited` / `email_not_confirmed` / `invalid_credentials` |
| `src/lib/auth/http.ts` | Same-origin POST check, form parsing, email/password validation, site-origin resolution |
| `src/lib/auth/messages.ts` | Fixed error/notice/reason → text maps (no reflected query text) |
| `src/lib/auth/responses.ts` | No-store redirect/403 helpers |
| `src/app/auth/page.tsx` | `/auth`: sign-in + sign-up forms, error/notice alerts (incl. `email_not_confirmed` resend link), "not configured" state |
| `src/app/auth/actions/{sign-in,sign-up,sign-out,forgot-password,reset-password,resend-confirmation}/route.ts` | Form POST handlers (server-side Supabase calls; 303 redirects) |
| `src/app/auth/confirm/route.ts` | `/auth/confirm`: `token_hash` + `verifyOtp`, or PKCE `code` + `exchangeCodeForSession` |
| `src/app/auth/forgot-password/page.tsx` | Request a recovery email |
| `src/app/auth/resend-confirmation/page.tsx` | Request a new sign-up confirmation email (from the `email_not_confirmed` sign-in notice) |
| `src/app/auth/reset-password/page.tsx` | Set a new password; requires a recovery/OTP (`amr`) session |
| `src/app/auth/_components/email-request-form.tsx` | Shared email-link request layout used by forgot-password and resend-confirmation |
| `src/app/auth/auth-code-error/page.tsx` | Public error page for invalid/expired links and missing recovery sessions |
| `src/app/app/page.tsx`, `src/app/wizard/page.tsx` | Protected placeholder pages (dashboard shell / wizard) calling `requireUser` |
| `src/app/_components/protected-shell.tsx` | Shared authenticated header + sign-out form |
| `scripts/verify-auth-local.mts` | Local-only end-to-end verification against the running app + local stack |
| `tests/auth-*.test.mts` | Offline unit tests: redirect allowlist, claims/session/AMR helpers, sign-in error mapping, HTTP/CSRF helpers, messages, source boundaries |

## 3. Flows

All auth forms are plain HTML POST forms to same-origin route handlers that
use the **server** Supabase client, so auth works without client JavaScript.
The browser client (`src/lib/supabase/client.ts`) is available for future
client components; no page currently needs it.

| Flow | Path | Behaviour |
| --- | --- | --- |
| Sign in | `POST /auth/actions/sign-in` | `signInWithPassword`; on success 303 to sanitized `next`; unknown failures → `/auth?error=invalid_credentials&next=...`; Supabase `email_not_confirmed` → `/auth?error=email_not_confirmed&next=...` with a distinct notice + resend link (only returned after a correct password, so no account enumeration) |
| Sign up | `POST /auth/actions/sign-up` | `signUp` with `emailRedirectTo=/auth/confirm?next=<safe>`; local (confirmations off) returns a session and 303 to `next`; with confirmations on → `/auth?notice=check-email` |
| Resend confirmation | `POST /auth/actions/resend-confirmation` | `auth.resend({ type: "signup", email, options: { emailRedirectTo: /auth/confirm?next=/app } })`; always returns `sent=1` for valid-looking emails (no account enumeration) |
| Email confirm / recovery | `GET /auth/confirm` | Primary: `token_hash` + `type` → `verifyOtp`; default Supabase templates: PKCE `code` → `exchangeCodeForSession`; on failure → `/auth/auth-code-error?reason=link_expired` |
| Forgot password | `POST /auth/actions/forgot-password` | `resetPasswordForEmail` with `redirectTo=/auth/confirm?next=/auth/reset-password`; always returns `sent=1` for valid-looking email; local mail lands in Mailpit |
| Reset password | `POST /auth/actions/reset-password` | requires a verified session whose `amr` claim contains `otp` or `recovery` (see below); then `updateUser({ password })`; 303 to safe `next`. A normal password session is refused with `/auth/auth-code-error?reason=recovery_required` |
| Sign out | `POST /auth/actions/sign-out` | `signOut()` revokes the session server-side and clears auth cookies; 303 to `/auth?notice=signed-out` |
| Session refresh | `src/proxy.ts` | `getClaims()` refreshes a near-expiry session and writes rotated cookies to the browser; cache headers are set on responses that set cookies |

### Redirect safety

`next` is untrusted input. `safeNextPath()` accepts only same-origin relative
paths under the allowlist: `/app`, `/wizard` (and subpaths) and
`/auth/reset-password`. Absolute URLs, protocol-relative URLs (`//...`),
backslashes, control characters, encoded/plain dot segments escaping the
allowlist, unknown routes and malformed values fall back to `/app`. The raw
value is never echoed into forms or `Location` headers. Raw HTML on `/auth`
still contains Next's RSC router payload for the requested URL, not a
redirect target; the rendered form value and every redirect are sanitized.

### Verification and revocation

- Proxy and `requireUser` call `getClaims()` (verifies the JWT signature and
  expiry; refreshes through the cookie adapter when near expiry). `getSession()`
  is never trusted for authorization.
- `requireUser` also calls `getUser()` and requires `user.id === claims.sub`.
  That rejects deleted users and revoked sessions even while a stateless access
  token has not reached `exp` (e.g. replaying cookies after sign-out).
- `userFromClaims()` additionally rejects missing/expired `exp`, future `nbf`,
  blank `sub` and anonymous sessions.
- Protected pages call `requireUser` themselves in addition to the proxy gate.
- **Password reset reauthentication:** `/auth/reset-password` and
  `POST /auth/actions/reset-password` call `getRecoverySession()`; the verified
  claims must contain a recovery or OTP entry in `amr`
  (`[{ method: "otp" | "recovery" }]`). A normal password sign-in carries
  `[{ method: "password" }]` and is refused with
  `/auth/auth-code-error?reason=recovery_required` — a stolen cookie or an
  unattended signed-in browser cannot change the password. Both email-OTP
  confirmation paths (PKCE `code` and `token_hash` + `verifyOtp`) produce an
  OTP `amr` and are verified live.
- `supabase/config.jsonc` now sets `auth.email.secure_password_change: true`
  (local parity with the hosted setting; restart the local stack for it to take
  effect). GoTrue treats sessions created in the last 24 hours as recent
  sign-ins, so recovery/OTP sessions can still update the password. The app-level
  AMR gate is enforced regardless of this setting.

### `/api/copilotkit`

AMO-30 replaces the temporary 503 guard with the verified Supabase session:

- every method calls `getVerifiedSession()` (the same `getClaims()` +
  `getUser()` check used by protected pages); unauthenticated requests receive
  `401 {"error":"Authentication required"}` with `cache-control: no-store`;
- the route builds a fresh `CopilotRuntime`, Mastra request context and agent
  registry for the verified user on every request. `resourceId` and the server
  `RequestContext` come only from the session, never from the request body,
  AG-UI context, headers or a client thread id;
- there is no shared `demo-user` identity. Managed Intelligence/threads remain
  opt-in for local development only; Preview/Production use the per-request
  in-memory runner. Durable thread persistence and cross-request history
  ownership remain AMO-72 work.
- **Paid model inference is fail-closed in built environments.** After the
  session check, **authenticated agent discovery (`GET /api/copilotkit/info`)
  remains `200`** so the mounted CopilotKit provider does not fail with a 503
  console error when a customer opens the wizard or dashboard. Only the
  model-calling runtime routes (`agent/run`, `agent/suggest`, `transcribe`)
  consume a paid request reservation; `agent/connect`, `agent/stop`, thread
  and inspector traffic are never charged. Actual agent execution is
  fail-closed: Preview/Production return `503` unless
  `AMO_ENABLE_PAID_INFERENCE` is exactly `"true"`, and when enabled they call
  the durable Supabase RPC `reserve_ai_inference()` before constructing a
  runtime. The RPC derives the owner from the verified JWT, serializes that
  user's reservations, and enforces server-owned minute/daily request and
  estimated-cost limits from `private.ai_inference_limits` (added by
  `20261231000004_ai_inference_controls.sql`). Every actual provider attempt
  then reserves its own per-call budget through `reserve_ai_model_call()`
  against the shared total envelope (migration `20261231000005`); the model
  wrapper covers retries and multi-step tool loops. A missing migration, RPC
  error or malformed response returns `503`; request limits return `429` with
  `Retry-After`, and a denied per-call budget throws a safe model error before
  any provider call. The metered runtime also receives the durable Supabase
  strategy workspace store (migration `20261231000006`), so agent state is
  owner-scoped and survives requests. Development and test keep the local demo
  path open.

The proxy still refreshes the session for API requests, but it does not
redirect or return 401 there; the route handler owns the API response.

## 4. Environment variables

| Variable | Scope | Notes |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | browser + server | Local `http://127.0.0.1:54321`; hosted project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | browser + server | Local publishable key from `supabase status`; hosted publishable key. Never a secret/service key |
| `NEXT_PUBLIC_SITE_URL` | server (email links) | Canonical app origin (`http://localhost:3000` local). Must be allowlisted in Supabase Auth URL Configuration |
| `SUPABASE_URL`, `SUPABASE_SECRET_KEY` | local verification script only | Server-only; never `NEXT_PUBLIC_*`, never imported by `src/`. Local secrets from `supabase status`; used for synthetic-user lookup/cleanup + `generateLink` |
| `SUPABASE_SERVICE_ROLE_KEY` | Preview/Production server-only AI budget admin | Read only by `src/lib/ai-inference/budget-admin.ts`, imported only by the CopilotKit route. Executes only the two server-only budget RPCs; never user-scoped data access. Never expose as `NEXT_PUBLIC_*` |
| `AUTH_VERIFY_APP_URL` | local verification script | Running app origin (default `http://localhost:3000`) |
| `AUTH_VERIFY_EXPECT_API_STATUS` | local verification script | Expected anonymous `/api/copilotkit` status; default `401`. Set empty to skip the check |
| `AUTH_VERIFY_EXPECT_AUTH_RUNTIME_STATUS` | local verification script | Expected authenticated `/api/copilotkit/info` discovery status; default `200`. Set empty to skip |
| `MAILPIT_URL` | local verification script | Default `http://127.0.0.1:54324` |
| `AMO_ENABLE_PAID_INFERENCE` | Preview/Production server | Failure gate for paid agent execution. Absent/`false` → execution `503`; discovery remains `200`. Only set after explicit approval |
| `AMO_PAID_INFERENCE_RATE_LIMIT_PER_MINUTE` | obsolete | No longer used by the runtime; limits are configured in `private.ai_inference_limits` and enforced by `reserve_ai_inference()` |

`.env.example` documents placeholders only. `.env.local` is git-ignored; never
commit real keys. Supabase local redirect URLs in `supabase/config.jsonc`
allow `http://localhost:3000/auth/confirm`, `/auth/callback` and
`/reset-password`; GoTrue also accepted `http://localhost:<port>/auth/confirm`
for an alternate local port during verification, but the documented default is
port 3000.

## 5. Local verification

Prerequisites: Docker + local stack running (`supabase start`; API
`127.0.0.1:54321`), Node per `.nvmrc` (24.22.3; `>=22.13.0` supported), and a
production build (or dev server) of the app with auth env loaded.

```bash
# 1. Local env (git-ignored). Do not paste the output into logs/tickets.
{
  echo 'NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321'
  supabase status -o env \
    --override-name auth.publishable_key=NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY \
    --override-name auth.secret_key=SUPABASE_SECRET_KEY \
    --override-name api.url=SUPABASE_URL \
    | grep -E '^(NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY|SUPABASE_SECRET_KEY|SUPABASE_URL|MAILPIT_URL)='
  echo 'NEXT_PUBLIC_SITE_URL=http://localhost:3000'
} > .env.local

# 2. Build + start the app on the canonical local origin (port 3000).
npm run build
npm run start:standalone

# 3. In another shell, run the local-only end-to-end verification.
npm run verify:auth:local
```

If port 3000 is occupied, run the app on another loopback port and build with
matching `NEXT_PUBLIC_SITE_URL`, e.g.:

```bash
NEXT_PUBLIC_SITE_URL=http://localhost:3100 npm run build
PORT=3100 npm run start:standalone
AUTH_VERIFY_APP_URL=http://localhost:3100 npm run verify:auth:local
```

`npm run verify:auth:local` refuses non-loopback URLs, creates unique synthetic
`example.invalid` users A/B through the real sign-up action, and checks:

1. anonymous `/app` and `/wizard` → 307 `/auth?next=<safe>`; anonymous
   `/auth/reset-password` → `/auth/auth-code-error?reason=recovery_session_missing`;
2. public `/`, `/auth`, `/auth/forgot-password` and `/auth/resend-confirmation`
   stay reachable;
3. A sign-up with `next=https://evil.example` lands on `/app`; `/app` and
   `/wizard` render A's email (not B's);
4. proxy refresh: an expired session cookie is refreshed, new rotated cookies
   are returned and `/app` renders;
5. B signs up independently; A/B user IDs and `/app` content are distinct;
6. authenticated `/auth?next=<9 payloads>` always redirects to `/app`;
7. sign-out clears cookies, revoked refresh token is rejected by GoTrue and
   replaying the pre-sign-out cookies cannot render `/app`;
8. wrong password → `invalid_credentials`; sign-in with `next=//evil.example`
   lands on `/app`;
9. a normal password session (AMR `password`) is refused by
   `/auth/reset-password` and the reset action with `recovery_required`; the
   attempted new password does not work and the real password is unchanged;
10. recovery session AMR contains `otp`/`recovery`; forgot-password → Mailpit
   email → GoTrue verify → `/auth/confirm` (PKCE
   code exchange in the default template) → `/auth/reset-password` → new
   password works, old password fails;
11. `token_hash` + `verifyOtp` path via local `admin.generateLink` (also carries
   an OTP AMR);
12. invalid confirm token → `/auth/auth-code-error` (safe, no external next);
13. anonymous `/api/copilotkit` requests return `401`; authenticated
    `/api/copilotkit/info` discovery returns `200` even while execution is
    disabled; execution remains `503` unless paid inference is explicitly
    enabled and the durable reservation succeeds.

Synthetic users are deleted in a `finally` block when `SUPABASE_SECRET_KEY` is
available. The script never prints keys, passwords or tokens. Mailpit:
`http://127.0.0.1:54324`.

Offline tests (no Supabase required, run in CI):

```bash
npm test                 # includes tests/auth-*.test.mts
npx tsc --noEmit
npm run typecheck:channel
npm run build
```

Local evidence for this change (2026-12-23): production build on
`http://localhost:3100` with local stack `127.0.0.1:54321`; all **13** live
checks passed, including the normal-password-session reset block, AMR
assertions on both recovery paths, Mailpit recovery and `token_hash`
verification. The shared local stack was not restarted during that run (other
agents were using the database), so GoTrue's `secure_password_change` was
still `false` in the running containers; the app-level AMR gate was exercised
and is the control that does not depend on a stack restart. The committed
config enables `secure_password_change` on the next `supabase start`.

## 6. Hosted / preview (not performed; B8/B9)

Before enabling auth on a hosted environment:

1. Create an isolated Supabase project/branch (**not** the legacy
   `ebciz…` / `icpzz…` projects) and set Vercel env vars for **Preview** only
   after approval: `NEXT_PUBLIC_SUPABASE_URL`,
   `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_SITE_URL`. The only
   app-code secret-key use is the narrow server-only AI budget admin path
   described above; never expose a secret key to the browser or use it for
   user-scoped data access.
2. In Supabase Auth → URL Configuration set the exact site URL and redirect
   allowlist: `<origin>/auth/confirm`, `<origin>/auth/reset-password`
   (preview origins wildcarded only for the isolated preview if needed).
3. Enable email confirmations and configure SMTP. For the PKCE `token_hash`
   flow, set the confirm/recovery templates to link to
   `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email&next=/app`
   and
   `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery&next=/auth/reset-password`.
   The default `{{ .ConfirmationURL }}` templates also work through the PKCE
   `code` branch of `/auth/confirm` (verified locally with Mailpit).
4. Enable **Secure password change** (`auth.email.secure_password_change =
   true`, Auth → Providers → Email in the Dashboard). GoTrue then requires a
   recent sign-in (<24h) or reauthentication for `updateUser({ password })`;
   recovery/OTP sessions count. This is defense in depth behind the app's
   `amr` gate. Optionally also enable `require_current_password` so a normal
   signed-in session must supply its current password; this page never accepts
   normal sessions.
5. Keep self-signup policy / invite-only provisioning an explicit product
   decision; local signup is enabled for synthetic tests.

## 7. Known limitations / follow-ups

- No OAuth/social, guest, magic-link UI, MFA, account deletion, profile edit or
  invite/admin provisioning in this MVP.
- `/auth/callback` is not implemented (no OAuth/PKCE code needs it; `/auth/confirm`
  handles email codes). Add it only when an OAuth provider is introduced.
- No Playwright/browser E2E in this change; verification is HTTP-level against
  the real server + local Supabase, plus offline unit tests.
- The reset page only supports recovery/OTP sessions. A normally signed-in user
  who wants to change their password must request a reset link (or use the
  verified `email_not_confirmed` resend flow for an unconfirmed account); an
  in-app current-password change form is a future authenticated-settings task.
- The `resend-confirmation` action is implemented and the `email_not_confirmed`
  mapping/notice is unit-tested, but the live local stack runs with email
  confirmations disabled, so an actual `email_not_confirmed` response and the
  resend SMTP delivery were not exercised live. They require a
  confirmations-enabled environment (hosted/preview) to verify.
- `/api/copilotkit` verifies the Supabase session and builds per-request
  identity-scoped agents; anonymous requests return `401`. Authenticated
  discovery is allowed; paid agent execution is fail-closed in
  Preview/Production until explicitly approved and the durable
  per-user/minute/daily/cost reservation succeeds. Managed thread
  persistence/ownership remains AMO-72.
- A stateless access token stays cryptographically valid until `exp` after
  sign-out; the proxy alone (`getClaims`) cannot detect revocation. Protected
  pages call `getUser()` (via `requireUser`) so revoked/deleted sessions are
  rejected there. Keep the local JWT expiry short (3600s) and consider
  `getUser()` for future sensitive API routes.
- Hosted preview/production auth, email deliverability, and real Vercel env
  wiring were not verified (no deployment or remote DB changes in AMO-38).
