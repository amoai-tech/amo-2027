import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const src = path.join(root, "src");

function listFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    return statSync(full).isDirectory() ? listFiles(full) : [full];
  });
}

function read(relativePath: string): string {
  return readFileSync(path.join(root, relativePath), "utf8");
}

const appFiles = listFiles(src).filter((file) => /\.(?:ts|tsx|mts)$/.test(file));

test("application source never references a Supabase secret or service-role key", () => {
  const forbidden = [
    /SUPABASE_SECRET_KEY/,
    /SUPABASE_SERVICE_ROLE/,
    /SERVICE_ROLE_KEY/,
    /sb_secret_/,
  ];
  for (const file of appFiles) {
    const content = readFileSync(file, "utf8");
    for (const pattern of forbidden) {
      assert.doesNotMatch(
        content,
        pattern,
        `${path.relative(root, file)} must not reference a server-only Supabase key`,
      );
    }
  }
});

test("MVP auth has no OAuth, social, guest or anonymous sign-in", () => {
  const forbidden = [
    /signInWithOAuth/,
    /signInAnonymously/,
    /signInWithIdToken/,
    /signInWithWeb3/,
    /signInWithSSO/,
  ];
  for (const file of appFiles) {
    const content = readFileSync(file, "utf8");
    for (const pattern of forbidden) {
      assert.doesNotMatch(
        content,
        pattern,
        `${path.relative(root, file)} must not add OAuth/anonymous auth for the MVP`,
      );
    }
  }
});

test("server verification uses getClaims and getUser, never getSession on its own", () => {
  const requireUser = read("src/lib/auth/require-user.ts");
  assert.match(requireUser, /\.auth\.getClaims\(/);
  assert.match(requireUser, /\.auth\.getUser\(/);
  assert.doesNotMatch(requireUser, /\.auth\.getSession\(/);

  const proxy = read("src/lib/supabase/proxy.ts");
  assert.match(proxy, /\.auth\.getClaims\(/);
  assert.doesNotMatch(proxy, /\.auth\.getSession\(/);
});

test("proxy entry point and protected pages are wired", () => {
  const proxyEntry = read("src/proxy.ts");
  assert.match(proxyEntry, /export async function proxy\(/);
  assert.match(proxyEntry, /export const config/);

  for (const [page, nextPath] of [
    ["src/app/app/page.tsx", "/app"],
    ["src/app/wizard/page.tsx", "/wizard"],
  ] as const) {
    const content = read(page);
    assert.match(content, /requireUser\(/);
    assert.ok(content.includes(`requireUser("${nextPath}")`), page);
  }
});

test("CopilotKit uses the verified server session instead of the removed fail-closed guard", () => {
  const route = read("src/app/api/copilotkit/[[...slug]]/route.ts");
  assert.match(route, /getVerifiedSession/);
  assert.match(route, /createStrategyRequestContext/);
  assert.match(route, /resourceId: session\.user\.id/);
  assert.doesNotMatch(route, /guardManagedChat|demo-user|status: 503/);
});

test("browser client only imports the browser-safe Supabase helper", () => {
  const client = read("src/lib/supabase/client.ts");
  assert.match(client, /createBrowserClient/);
  assert.match(client, /requireSupabaseEnv/);
  assert.doesNotMatch(client, /createServerClient|@\/lib\/supabase\/server/);
});

test("password reset requires a recovery/OTP AMR claim before updateUser", () => {
  const requireUser = read("src/lib/auth/require-user.ts");
  assert.match(requireUser, /hasRecoveryOrOtpAmr\(/);
  assert.match(requireUser, /getRecoverySession\(/);

  for (const file of [
    "src/app/auth/actions/reset-password/route.ts",
    "src/app/auth/reset-password/page.tsx",
  ]) {
    const content = read(file);
    assert.match(content, /getRecoverySession\(/, file);
    assert.doesNotMatch(content, /getVerifiedUser\(/, file);
  }

  const resetRoute = read("src/app/auth/actions/reset-password/route.ts");
  const gateIndex = resetRoute.indexOf("getRecoverySession()");
  const updateIndex = resetRoute.indexOf("updateUser(");
  assert.ok(gateIndex !== -1 && updateIndex !== -1, "reset route must gate and update");
  assert.ok(gateIndex < updateIndex, "recovery/OTP gate must run before updateUser");
});

test("unconfirmed-email sign-in uses the mapped code and exposes a resend path", () => {
  const signIn = read("src/app/auth/actions/sign-in/route.ts");
  assert.match(signIn, /mapSignInError\(/);
  assert.doesNotMatch(signIn, /"invalid_credentials"/);

  const authPage = read("src/app/auth/page.tsx");
  assert.match(authPage, /\/auth\/resend-confirmation/);
  assert.match(authPage, /email_not_confirmed/);

  const resendPage = read("src/app/auth/resend-confirmation/page.tsx");
  assert.match(resendPage, /\/auth\/actions\/resend-confirmation/);
  const resendRoute = read("src/app/auth/actions/resend-confirmation/route.ts");
  assert.match(resendRoute, /auth\.resend\(/);
  assert.match(resendRoute, /type: "signup"/);
});

test("local Supabase config enables secure_password_change for password updates", () => {
  const config = read("supabase/config.jsonc");
  assert.match(config, /"secure_password_change": true/);
});
