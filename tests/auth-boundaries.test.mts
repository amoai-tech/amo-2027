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

test("the existing non-development CopilotKit fail-closed guard is preserved", () => {
  const route = read("src/app/api/copilotkit/[[...slug]]/route.ts");
  assert.match(route, /guardManagedChat/);
  assert.doesNotMatch(route, /signIn|requireUser|getClaims/);
});

test("browser client only imports the browser-safe Supabase helper", () => {
  const client = read("src/lib/supabase/client.ts");
  assert.match(client, /createBrowserClient/);
  assert.match(client, /requireSupabaseEnv/);
  assert.doesNotMatch(client, /createServerClient|@\/lib\/supabase\/server/);
});
