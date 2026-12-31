/**
 * Local-only AMO-38 auth verification.
 *
 * Drives the real Next.js app over HTTP against the disposable local Supabase
 * stack (127.0.0.1:54321) with synthetic `.invalid` users. Proves:
 *   - anonymous /app and /wizard redirect to /auth with a safe next
 *   - synthetic A/B sign-up and sign-in through the real form actions
 *   - session refresh through the proxy (expired session cookie -> new tokens)
 *   - sign-out clears cookies, revokes the refresh token and blocks replay
 *   - rejected external/encoded `next` values (sign-up, sign-in, /auth, confirm)
 *   - a normal password session cannot use /auth/reset-password; only a
 *     recovery/OTP (`amr`) session can change the password
 *   - Mailpit recovery link -> /auth/confirm -> /auth/reset-password -> new login
 *   - token_hash + verifyOtp confirmation path (via local admin generateLink)
 *   - public resend-confirmation page is reachable
 *   - /api/copilotkit rejects anonymous requests with 401; the authenticated
 *     runtime stays gated (503 by default) until paid inference is explicitly
 *     approved. With the gate enabled, discovery advertises the registered
 *     agents.
 *
 * SAFETY: refuses any non-loopback Supabase/app URL. Uses the local secret key
 * only from the environment (SUPABASE_SECRET_KEY, see .env.local) for admin
 * user lookup, generateLink and cleanup. Never prints keys, passwords or
 * tokens. Never runs in CI / `npm test`; never touches remote Supabase.
 *
 * Usage (app must already be running at AUTH_VERIFY_APP_URL, default
 * http://localhost:3000; see docs/auth.md):
 *   npm run verify:auth:local
 *   AUTH_VERIFY_APP_URL=http://localhost:3100 npm run verify:auth:local
 */
import dotenv from "dotenv";
import { createClient } from "@supabase/supabase-js";
import assert from "node:assert/strict";

// Load gitignored local env (same file Next.js uses). Existing environment
// variables win; dotenv does not override them.
dotenv.config({ path: ".env.local" });
dotenv.config({ path: ".env" });

const SUPABASE_URL = (
  process.env.NEXT_PUBLIC_SUPABASE_URL ??
  process.env.SUPABASE_URL ??
  ""
).trim();
const PUBLISHABLE_KEY = (
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? ""
).trim();
const SECRET_KEY = (process.env.SUPABASE_SECRET_KEY ?? "").trim();
const APP_URL = (process.env.AUTH_VERIFY_APP_URL ?? "http://localhost:3000")
  .trim()
  .replace(/\/$/, "");
const MAILPIT_URL = (process.env.MAILPIT_URL ?? "http://127.0.0.1:54324")
  .trim()
  .replace(/\/$/, "");
const EXPECT_API_STATUS = (
  process.env.AUTH_VERIFY_EXPECT_API_STATUS ?? "401"
).trim();
const EXPECT_AUTH_RUNTIME_STATUS = (
  process.env.AUTH_VERIFY_EXPECT_AUTH_RUNTIME_STATUS ?? "503"
).trim();

function assertLoopback(name: string, value: string): void {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} is not a valid URL: ${JSON.stringify(value)}`);
  }
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname)) {
    throw new Error(
      `${name} must point at a loopback address (local-only verification); got ${url.hostname}`,
    );
  }
}

assertLoopback("NEXT_PUBLIC_SUPABASE_URL", SUPABASE_URL);
assertLoopback("AUTH_VERIFY_APP_URL", APP_URL);
assertLoopback("MAILPIT_URL", MAILPIT_URL);
assert.ok(PUBLISHABLE_KEY, "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY is required");

const runId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const emailA = `amo-auth-a-${runId}@example.invalid`;
const emailB = `amo-auth-b-${runId}@example.invalid`;
const passwordA = `Amo-A-${runId}-Pass!`;
const passwordB = `Amo-B-${runId}-Pass!`;
const newPasswordA = `Amo-A-${runId}-New!`;

const admin = SECRET_KEY
  ? createClient(SUPABASE_URL, SECRET_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
  : null;
const anon = createClient(SUPABASE_URL, PUBLISHABLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

// --- Tiny cookie jar + session codec (mirrors @supabase/ssr base64url format) ---

const SESSION_BASE = /^sb-.+-auth-token$/;
const SESSION_CHUNK = /^sb-.+-auth-token\.\d+$/;

type StoredSession = {
  access_token: string;
  refresh_token: string;
  expires_at?: number;
  expires_in?: number;
  user: { id: string; email?: string };
};

class CookieJar {
  private cookies = new Map<string, string>();

  setFromResponse(response: Response): void {
    const headers = response.headers as Headers & {
      getSetCookie?: () => string[];
    };
    const setCookies =
      typeof headers.getSetCookie === "function"
        ? headers.getSetCookie()
        : (() => {
            const single = response.headers.get("set-cookie");
            return single ? [single] : [];
          })();

    for (const raw of setCookies) {
      const [pair, ...attrs] = raw.split(";");
      const eq = pair.indexOf("=");
      if (eq === -1) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      const lowerAttrs = attrs.map((attr) => attr.trim().toLowerCase());
      const cleared =
        value === "" ||
        lowerAttrs.some((attr) => attr === "max-age=0" || attr.startsWith("max-age=-")) ||
        lowerAttrs.some((attr) => attr.startsWith("expires=thu, 01 jan 1970"));
      if (cleared) {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, value);
      }
    }
  }

  header(): string {
    return [...this.cookies.entries()]
      .map(([name, value]) => `${name}=${value}`)
      .join("; ");
  }

  names(): string[] {
    return [...this.cookies.keys()];
  }

  get(name: string): string | undefined {
    return this.cookies.get(name);
  }

  set(name: string, value: string): void {
    this.cookies.set(name, value);
  }

  delete(name: string): void {
    this.cookies.delete(name);
  }
}

function baseSessionName(jar: CookieJar): string | null {
  const names = jar.names();
  return (
    names.find((name) => SESSION_BASE.test(name)) ??
    names.find((name) => SESSION_CHUNK.test(name))?.replace(/\.\d+$/, "") ??
    null
  );
}

function readSession(jar: CookieJar): StoredSession | null {
  const base = baseSessionName(jar);
  if (!base) return null;
  let encoded = jar.get(base) ?? "";
  if (!encoded) {
    const chunks = jar
      .names()
      .filter((name) => name.startsWith(`${base}.`))
      .sort((a, b) => Number(a.slice(base.length + 1)) - Number(b.slice(base.length + 1)));
    encoded = chunks.map((name) => jar.get(name) ?? "").join("");
  }
  if (!encoded) return null;
  try {
    const json = encoded.startsWith("base64-")
      ? Buffer.from(encoded.slice("base64-".length), "base64url").toString("utf8")
      : encoded;
    return JSON.parse(json) as StoredSession;
  } catch {
    return null;
  }
}

/** Rewrites the session cookie; used only to simulate an expired session. */
function writeSession(jar: CookieJar, session: StoredSession): void {
  const base = baseSessionName(jar);
  assert.ok(base, "no session cookie to rewrite");
  for (const name of jar.names()) {
    if (name === base || name.startsWith(`${base}.`)) jar.delete(name);
  }
  const encoded = `base64-${Buffer.from(JSON.stringify(session), "utf8").toString("base64url")}`;
  const chunkSize = 3000;
  if (encoded.length <= chunkSize) {
    jar.set(base, encoded);
    return;
  }
  for (let i = 0; i * chunkSize < encoded.length; i += 1) {
    jar.set(`${base}.${i}`, encoded.slice(i * chunkSize, (i + 1) * chunkSize));
  }
}

// --- HTTP helpers ---

type FormPost = {
  jar: CookieJar;
  path: string;
  form: Record<string, string>;
  origin?: string | null;
};

async function appFetch(
  jar: CookieJar,
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(init.headers);
  const cookie = jar.header();
  if (cookie) headers.set("cookie", cookie);
  const response = await fetch(new URL(path, APP_URL), {
    redirect: "manual",
    ...init,
    headers,
  });
  jar.setFromResponse(response);
  return response;
}

function postForm(jar: CookieJar, path: string, form: Record<string, string>, origin: string | null = APP_URL): Promise<Response> {
  const headers: Record<string, string> = {
    "content-type": "application/x-www-form-urlencoded",
  };
  if (origin !== null) headers.origin = origin;
  return appFetch(jar, path, {
    method: "POST",
    headers,
    body: new URLSearchParams(form).toString(),
  });
}

function locationOf(response: Response): URL {
  const location = response.headers.get("location");
  assert.ok(location, `expected a Location header (status ${response.status})`);
  const url = new URL(location, APP_URL);
  assert.equal(url.origin, new URL(APP_URL).origin, `redirect left the app origin: ${location}`);
  return url;
}

async function expectPage(jar: CookieJar, path: string, expectedStatus: number, contains?: string): Promise<string> {
  const response = await appFetch(jar, path);
  const body = await response.text();
  assert.equal(response.status, expectedStatus, `GET ${path} -> ${response.status}`);
  if (contains !== undefined) {
    assert.ok(body.includes(contains), `GET ${path} body did not include expected text`);
  }
  return body;
}

function assertRedirectsToAuth(response: Response, expectedNext: string): void {
  assert.equal(response.status, 307, `expected 307, got ${response.status}`);
  const url = locationOf(response);
  assert.equal(url.pathname, "/auth");
  assert.equal(url.searchParams.get("next"), expectedNext);
}

async function expectNoSession(jar: CookieJar): Promise<void> {
  assert.equal(readSession(jar), null, "expected no session cookies");
  const response = await appFetch(jar, "/app");
  assertRedirectsToAuth(response, "/app");
}

async function waitForEmailLink(email: string, timeoutMs = 12_000): Promise<string> {
  const normalized = email.toLowerCase();
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const listResponse = await fetch(`${MAILPIT_URL}/api/v1/messages`);
    assert.ok(listResponse.ok, `Mailpit list failed: ${listResponse.status}`);
    const list = (await listResponse.json()) as {
      messages?: Array<{ ID: string; To?: Array<{ Address?: string }> }>;
    };
    const match = (list.messages ?? []).find((message) =>
      (message.To ?? []).some((to) => (to.Address ?? "").toLowerCase() === normalized),
    );
    if (match) {
      const detailResponse = await fetch(`${MAILPIT_URL}/api/v1/message/${match.ID}`);
      assert.ok(detailResponse.ok, `Mailpit message failed: ${detailResponse.status}`);
      const detail = (await detailResponse.json()) as { HTML?: string; Text?: string };
      const html = detail.HTML ?? "";
      const text = detail.Text ?? "";
      const candidate =
        html.match(/href="([^"]+)"/)?.[1] ??
        text.match(/https?:\/\/[^\s)]+/)?.[0];
      assert.ok(candidate, "recovery email contained no link");
      return candidate.replace(/&amp;/g, "&");
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  throw new Error(`no Mailpit email for synthetic recipient arrived within ${timeoutMs}ms`);
}

async function adminUserByEmail(email: string): Promise<{ id: string } | null> {
  if (!admin) return null;
  const { data, error } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (error) throw new Error(`admin listUsers failed: ${error.message}`);
  const user = data.users.find((candidate) => candidate.email?.toLowerCase() === email.toLowerCase());
  return user ? { id: user.id } : null;
}

function jwtPayload(token: string): Record<string, unknown> {
  const encoded = token.split(".")[1];
  assert.ok(encoded, "access token is not a JWT");
  return JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as Record<string, unknown>;
}

function amrHasRecoveryOrOtp(claims: Record<string, unknown>): boolean {
  const amr = claims.amr;
  if (!Array.isArray(amr)) return false;
  return amr.some((entry) => {
    if (entry === null || typeof entry !== "object") return false;
    const method = (entry as Record<string, unknown>).method;
    return method === "otp" || method === "recovery";
  });
}

// --- Test steps ---

let passed = 0;
const usedEmails: string[] = [];

async function step(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
    passed += 1;
    console.log(`PASS  ${name}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`FAIL  ${name}\n      ${message}`);
    throw error;
  }
}

const jarA = new CookieJar();
const jarB = new CookieJar();
const jarRecovery = new CookieJar();
const jarTokenHash = new CookieJar();
let sessionA: StoredSession | null = null;
let sessionB: StoredSession | null = null;
let refreshTokenAfterSignOutA = "";

async function main(): Promise<void> {
  console.log(`Local auth verification against ${APP_URL} (Supabase ${SUPABASE_URL})`);
  console.log(`Synthetic users: ${emailA} (A), ${emailB} (B)`);
  usedEmails.push(emailA, emailB);

  await step("anonymous /app, /wizard and reset-password redirect safely", async () => {
    const anonymous = new CookieJar();
    const app = await appFetch(anonymous, "/app");
    assertRedirectsToAuth(app, "/app");
    const wizard = await appFetch(anonymous, "/wizard?step=2");
    assertRedirectsToAuth(wizard, "/wizard?step=2");

    const reset = await appFetch(anonymous, "/auth/reset-password");
    assert.equal(reset.status, 307, `anonymous reset page status ${reset.status}`);
    const resetLocation = locationOf(reset);
    assert.equal(resetLocation.pathname, "/auth/auth-code-error");
    assert.equal(resetLocation.searchParams.get("reason"), "recovery_session_missing");
  });

  await step("public /, /auth, forgot-password and resend-confirmation remain reachable", async () => {
    const anonymous = new CookieJar();
    await expectPage(anonymous, "/", 200);
    const auth = await expectPage(anonymous, "/auth", 200, "Sign in to AMO 2027");
    assert.ok(auth.includes('action="/auth/actions/sign-in"'));
    assert.ok(auth.includes('action="/auth/actions/sign-up"'));
    await expectPage(anonymous, "/auth/forgot-password", 200, "Reset your password");
    await expectPage(anonymous, "/auth/resend-confirmation", 200, "Resend confirmation email");
  });

  await step("synthetic A signs up; external next is rejected; /app and /wizard are reachable", async () => {
    const response = await postForm(jarA, "/auth/actions/sign-up", {
      email: emailA,
      password: passwordA,
      confirm_password: passwordA,
      next: "https://evil.example",
    });
    assert.equal(response.status, 303, `sign-up status ${response.status}`);
    assert.equal(locationOf(response).pathname, "/app", "external next must fall back to /app");
    sessionA = readSession(jarA);
    assert.ok(sessionA, "sign-up did not set a Supabase session cookie");
    assert.equal(sessionA.user.email?.toLowerCase(), emailA);

    const app = await expectPage(jarA, "/app", 200, emailA);
    assert.ok(!app.includes(emailB), "/app must not contain B's email");
    await expectPage(jarA, "/wizard", 200, emailA);
  });

  await step("authenticated runtime is gated unless paid inference is approved", async () => {
    if (EXPECT_AUTH_RUNTIME_STATUS === "") {
      console.log("SKIP  authenticated runtime status check");
      return;
    }
    const response = await appFetch(jarA, "/api/copilotkit/info");
    assert.equal(
      response.status,
      Number(EXPECT_AUTH_RUNTIME_STATUS),
      `authenticated runtime status ${response.status}`,
    );
    assert.equal(response.headers.get("cache-control"), "no-store");
    const body = (await response.json()) as {
      agents?: Record<string, unknown>;
      error?: string;
    };
    if (response.status === 200) {
      assert.ok(body.agents, "runtime info must advertise its agents");
      assert.ok("default" in body.agents, "runtime must advertise the default agent");
      assert.ok("amo-strategy-agent" in body.agents, "runtime must advertise the strategy agent");
    } else {
      assert.ok(body.error, "gated runtime response should explain why");
    }
  });

  await step("proxy refresh: an expired session cookie is refreshed and new cookies are sent", async () => {
    const before = readSession(jarA);
    assert.ok(before, "expected a session before refresh");
    const accessTokenBefore = before.access_token;
    writeSession(jarA, {
      ...before,
      expires_at: Math.floor(Date.now() / 1000) - 300,
      expires_in: 1,
    });

    const response = await appFetch(jarA, "/app");
    assert.equal(response.status, 200, "protected page should render after refresh");
    assert.match(response.headers.get("cache-control") ?? "", /no-store/);
    const after = readSession(jarA);
    assert.ok(after, "refresh did not write a new session cookie");
    assert.notEqual(after.access_token, accessTokenBefore, "access token was not refreshed");
    assert.ok((after.expires_at ?? 0) > Math.floor(Date.now() / 1000), "refreshed session should not be expired");
    assert.equal(after.user.id, before.user.id);
    sessionA = after;
  });

  await step("synthetic B signs up independently; A and B sessions are distinct", async () => {
    const response = await postForm(jarB, "/auth/actions/sign-up", {
      email: emailB,
      password: passwordB,
      confirm_password: passwordB,
      next: "/wizard",
    });
    assert.equal(response.status, 303, `sign-up status ${response.status}`);
    assert.equal(locationOf(response).pathname, "/wizard");
    sessionB = readSession(jarB);
    assert.ok(sessionB, "B sign-up did not set a session");
    assert.equal(sessionB.user.email?.toLowerCase(), emailB);
    assert.notEqual(sessionB.user.id, sessionA?.user.id, "A and B must have different user ids");

    const appB = await expectPage(jarB, "/app", 200, emailB);
    assert.ok(!appB.includes(emailA), "B's /app must not contain A's email");
    await expectPage(jarB, "/wizard", 200, emailB);
    const appA = await expectPage(jarA, "/app", 200, emailA);
    assert.ok(!appA.includes(emailB), "A's /app must not contain B's email");

    if (admin) {
      const userA = await adminUserByEmail(emailA);
      const userB = await adminUserByEmail(emailB);
      assert.ok(userA && userB, "admin lookup should find both synthetic users");
      assert.equal(userA.id, sessionA?.user.id);
      assert.equal(userB.id, sessionB?.user.id);
    }
  });

  await step("authenticated /auth ignores every unsafe next payload", async () => {
    const payloads = [
      "https://evil.example",
      "https://evil.example/app",
      "http://localhost:3000/app",
      "//evil.example",
      "///evil.example",
      "/\\evil.example",
      "/app/../evil",
      "/application",
      "javascript:alert(1)",
    ];
    for (const payload of payloads) {
      const response = await appFetch(jarA, `/auth?next=${encodeURIComponent(payload)}`);
      assert.equal(response.status, 307, `${payload}: status ${response.status}`);
      const location = locationOf(response);
      assert.equal(location.pathname, "/app", `${payload} must resolve to /app`);
      assert.equal(location.search, "", `${payload} must not preserve an external query`);
    }
    // Unauthenticated /auth never reflects the raw next into the form.
    const anonymous = new CookieJar();
    const html = await expectPage(
      anonymous,
      `/auth?next=${encodeURIComponent("https://evil.example")}`,
      200,
    );
    assert.ok(html.includes('name="next" value="/app"'), "form next must be the sanitized /app");
  });

  await step("sign-out clears cookies, revokes the refresh token and blocks replay", async () => {
    assert.ok(sessionA, "expected A to be signed in");
    refreshTokenAfterSignOutA = sessionA.refresh_token;
    const oldJar = new CookieJar();
    for (const name of jarA.names()) {
      const value = jarA.get(name);
      if (value !== undefined) oldJar.set(name, value);
    }

    const response = await postForm(jarA, "/auth/actions/sign-out", {});
    assert.equal(response.status, 303, `sign-out status ${response.status}`);
    assert.equal(locationOf(response).pathname, "/auth");
    assert.equal(locationOf(response).searchParams.get("notice"), "signed-out");
    await expectNoSession(jarA);

    // A stale copy of the pre-sign-out cookies must not render /app. The
    // verified claims pass the proxy, but requireUser's getUser() check
    // rejects the revoked session against the Auth server.
    const replay = await appFetch(oldJar, "/app");
    assertRedirectsToAuth(replay, "/app");

    const refreshResponse = await fetch(
      `${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`,
      {
        method: "POST",
        headers: {
          apikey: PUBLISHABLE_KEY,
          "content-type": "application/json",
        },
        body: JSON.stringify({ refresh_token: refreshTokenAfterSignOutA }),
      },
    );
    assert.ok(refreshResponse.status >= 400, `revoked refresh token was accepted (${refreshResponse.status})`);
  });

  await step("wrong password is rejected without revealing the account; sign-in works with a safe next", async () => {
    const badJar = new CookieJar();
    const bad = await postForm(badJar, "/auth/actions/sign-in", {
      email: emailA,
      password: "definitely-the-wrong-password",
      next: "/wizard",
    });
    assert.equal(bad.status, 303);
    const badLocation = locationOf(bad);
    assert.equal(badLocation.pathname, "/auth");
    assert.equal(badLocation.searchParams.get("error"), "invalid_credentials");
    assert.equal(badLocation.searchParams.get("next"), "/wizard");
    await expectNoSession(badJar);

    const signIn = await postForm(jarA, "/auth/actions/sign-in", {
      email: emailA,
      password: passwordA,
      next: "//evil.example",
    });
    assert.equal(signIn.status, 303);
    assert.equal(locationOf(signIn).pathname, "/app", "sign-in must not honor a protocol-relative next");
    sessionA = readSession(jarA);
    assert.ok(sessionA);
    assert.equal(sessionA.user.email?.toLowerCase(), emailA);
    await expectPage(jarA, "/app", 200, emailA);
  });

  await step("a normal password session cannot change the password (recovery/OTP AMR required)", async () => {
    assert.ok(sessionA, "expected A to be signed in with a password session");
    const normalClaims = jwtPayload(sessionA.access_token);
    assert.equal(
      amrHasRecoveryOrOtp(normalClaims),
      false,
      "password sign-in must not carry a recovery/OTP amr claim",
    );

    const page = await appFetch(jarA, "/auth/reset-password");
    assert.equal(page.status, 307, `normal-session reset page status ${page.status}`);
    const pageLocation = locationOf(page);
    assert.equal(pageLocation.pathname, "/auth/auth-code-error");
    assert.equal(pageLocation.searchParams.get("reason"), "recovery_required");

    const attackerPassword = `Attacker-${runId}-Pass!`;
    const blocked = await postForm(jarA, "/auth/actions/reset-password", {
      password: attackerPassword,
      confirm_password: attackerPassword,
      next: "/app",
    });
    assert.equal(blocked.status, 303, `blocked reset status ${blocked.status}`);
    const blockedLocation = locationOf(blocked);
    assert.equal(blockedLocation.pathname, "/auth/auth-code-error");
    assert.equal(blockedLocation.searchParams.get("reason"), "recovery_required");
    // The normal session is still valid and the password was not changed.
    await expectPage(jarA, "/app", 200, emailA);

    const attackerJar = new CookieJar();
    const attackerLogin = await postForm(attackerJar, "/auth/actions/sign-in", {
      email: emailA,
      password: attackerPassword,
      next: "/app",
    });
    assert.equal(attackerLogin.status, 303);
    assert.equal(locationOf(attackerLogin).searchParams.get("error"), "invalid_credentials");
    await expectNoSession(attackerJar);

    const realJar = new CookieJar();
    const realLogin = await postForm(realJar, "/auth/actions/sign-in", {
      email: emailA,
      password: passwordA,
      next: "/app",
    });
    assert.equal(realLogin.status, 303);
    assert.equal(locationOf(realLogin).pathname, "/app");
  });

  await step("forgot-password -> Mailpit link -> /auth/confirm -> /auth/reset-password -> new password", async () => {
    // Start from a clean anonymous jar for the recovery browser session.
    const forgot = await postForm(jarRecovery, "/auth/actions/forgot-password", {
      email: emailA,
    });
    assert.equal(forgot.status, 303, `forgot status ${forgot.status}`);
    const forgotLocation = locationOf(forgot);
    assert.equal(forgotLocation.pathname, "/auth/forgot-password");
    assert.equal(forgotLocation.searchParams.get("sent"), "1");

    const mailLink = await waitForEmailLink(emailA);
    const mailUrl = new URL(mailLink);
    let confirmUrl: URL;
    if (mailUrl.pathname.startsWith("/auth/v1/verify")) {
      // Default Supabase template: GoTrue verifies the token then redirects to
      // our redirectTo (/auth/confirm?next=/auth/reset-password) with a PKCE code.
      const verify = await fetch(mailLink, { redirect: "manual" });
      assert.equal(verify.status, 303, `verify link status ${verify.status}`);
      const location = verify.headers.get("location");
      assert.ok(location, "verify link had no redirect");
      confirmUrl = new URL(location, APP_URL);
    } else {
      confirmUrl = new URL(mailLink, APP_URL);
    }
    assert.equal(confirmUrl.origin, new URL(APP_URL).origin, "email link must return to the app origin");
    assert.equal(confirmUrl.pathname, "/auth/confirm");

    const confirm = await appFetch(jarRecovery, `${confirmUrl.pathname}${confirmUrl.search}`);
    assert.equal(confirm.status, 303, `confirm status ${confirm.status}`);
    const resetLocation = locationOf(confirm);
    assert.equal(resetLocation.pathname, "/auth/reset-password");
    const recoverySession = readSession(jarRecovery);
    assert.ok(recoverySession, "confirm did not establish a recovery session");
    const recoveryClaims = jwtPayload(recoverySession.access_token);
    assert.ok(
      amrHasRecoveryOrOtp(recoveryClaims),
      `recovery session is missing an otp/recovery amr claim: ${JSON.stringify(recoveryClaims.amr)}`,
    );

    await expectPage(jarRecovery, "/auth/reset-password", 200, "Choose a new password");
    const reset = await postForm(jarRecovery, "/auth/actions/reset-password", {
      password: newPasswordA,
      confirm_password: newPasswordA,
      next: "/app",
    });
    assert.equal(reset.status, 303, `reset status ${reset.status}`);
    assert.equal(locationOf(reset).pathname, "/app");
    sessionA = readSession(jarRecovery);
    assert.ok(sessionA);
    await expectPage(jarRecovery, "/app", 200, emailA);

    // Old password no longer works; the new password does.
    const oldPasswordJar = new CookieJar();
    const oldLogin = await postForm(oldPasswordJar, "/auth/actions/sign-in", {
      email: emailA,
      password: passwordA,
      next: "/app",
    });
    assert.equal(oldLogin.status, 303);
    assert.equal(locationOf(oldLogin).searchParams.get("error"), "invalid_credentials");
    const newLoginJar = new CookieJar();
    const newLogin = await postForm(newLoginJar, "/auth/actions/sign-in", {
      email: emailA,
      password: newPasswordA,
      next: "/app",
    });
    assert.equal(newLogin.status, 303);
    assert.equal(locationOf(newLogin).pathname, "/app");
    await expectPage(newLoginJar, "/app", 200, emailA);
    // Sign the recovery session out again so the jar is tidy.
    await postForm(jarRecovery, "/auth/actions/sign-out", {});
  });

  await step("token_hash + verifyOtp confirmation path works (admin generateLink)", async () => {
    if (!admin) {
      console.log("SKIP  token_hash check (SUPABASE_SECRET_KEY not set; local admin only)");
      return;
    }
    const generated = await admin.auth.admin.generateLink({
      type: "recovery",
      email: emailB,
    });
    assert.ok(generated.error === null, `generateLink failed: ${generated.error?.message}`);
    const tokenHash = generated.data.properties?.hashed_token;
    assert.ok(tokenHash, "generateLink returned no hashed_token");

    const confirm = await appFetch(
      jarTokenHash,
      `/auth/confirm?token_hash=${encodeURIComponent(tokenHash)}&type=recovery&next=${encodeURIComponent("/auth/reset-password")}`,
    );
    assert.equal(confirm.status, 303, `token_hash confirm status ${confirm.status}`);
    assert.equal(locationOf(confirm).pathname, "/auth/reset-password");
    const tokenHashSession = readSession(jarTokenHash);
    assert.ok(tokenHashSession, "verifyOtp did not establish a session");
    assert.equal(tokenHashSession.user.id, sessionB?.user.id);
    const tokenHashClaims = jwtPayload(tokenHashSession.access_token);
    assert.ok(
      amrHasRecoveryOrOtp(tokenHashClaims),
      `verifyOtp session is missing an otp/recovery amr claim: ${JSON.stringify(tokenHashClaims.amr)}`,
    );
    await expectPage(jarTokenHash, "/auth/reset-password", 200, "Choose a new password");
    await postForm(jarTokenHash, "/auth/actions/sign-out", {});
  });

  await step("invalid confirm link goes to the public error page, never to an external next", async () => {
    const jar = new CookieJar();
    const confirm = await appFetch(
      jar,
      `/auth/confirm?token_hash=not-a-real-token&type=recovery&next=${encodeURIComponent("https://evil.example")}`,
    );
    assert.equal(confirm.status, 303, `invalid confirm status ${confirm.status}`);
    const location = locationOf(confirm);
    assert.equal(location.pathname, "/auth/auth-code-error");
    assert.equal(location.searchParams.get("reason"), "link_expired");
    await expectPage(jar, "/auth/auth-code-error?reason=link_expired", 200, "Sign-in link problem");
    assert.equal(readSession(jar), null);
  });

  await step("/api/copilotkit rejects anonymous requests with 401", async () => {
    if (EXPECT_API_STATUS === "") {
      console.log("SKIP  /api/copilotkit status check (AUTH_VERIFY_EXPECT_API_STATUS empty)");
      return;
    }
    const response = await fetch(new URL("/api/copilotkit", APP_URL), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    assert.equal(response.status, Number(EXPECT_API_STATUS), `API status ${response.status}`);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const body = (await response.json()) as { error?: string };
    if (response.status === 401) {
      assert.equal(body.error, "Authentication required");
    }
  });
}

let failed = false;
try {
  await main();
} catch {
  failed = true;
} finally {
  if (admin) {
    for (const email of usedEmails) {
      try {
        const user = await adminUserByEmail(email);
        if (user) {
          const { error } = await admin.auth.admin.deleteUser(user.id);
          if (error) console.warn(`WARN  could not delete synthetic user ${email}: ${error.message}`);
        }
      } catch (error) {
        console.warn(`WARN  cleanup failed for ${email}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  } else {
    console.log("INFO  SUPABASE_SECRET_KEY not set: synthetic users were not cleaned up");
  }
}

if (failed) {
  console.error(`\nFAILED after ${passed} passing checks.`);
  process.exit(1);
}
console.log(`\nAll ${passed} local auth checks passed.`);
