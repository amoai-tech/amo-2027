import { test } from "node:test";
import assert from "node:assert/strict";
import {
  hasRecoveryOrOtpAmr,
  isProtectedPathname,
  RECOVERY_AMR_METHODS,
  userFromClaims,
} from "../src/lib/auth/session.ts";

const NOW = 1_800_000_000;

test("userFromClaims returns a minimal identity from valid claims", () => {
  assert.deepEqual(
    userFromClaims(
      {
        sub: "a0000000-0000-4000-8000-000000000001",
        email: "seed-user-a@example.invalid",
        exp: NOW + 3600,
        role: "authenticated",
        extra: "ignored",
      },
      NOW,
    ),
    {
      id: "a0000000-0000-4000-8000-000000000001",
      email: "seed-user-a@example.invalid",
    },
  );
});

test("userFromClaims tolerates a claims object without an email", () => {
  assert.deepEqual(userFromClaims({ sub: "user-1", exp: NOW + 1 }, NOW), {
    id: "user-1",
    email: null,
  });
});

test("userFromClaims rejects missing, blank or non-string subjects", () => {
  for (const sub of [undefined, null, "", "   ", 42, {}, ["x"]]) {
    assert.equal(
      userFromClaims({ sub, exp: NOW + 3600 }, NOW),
      null,
      JSON.stringify(sub),
    );
  }
});

test("userFromClaims rejects expired or missing exp claims", () => {
  const base = { sub: "user-1", email: "a@example.invalid" };
  assert.equal(userFromClaims({ ...base, exp: NOW - 1 }, NOW), null);
  assert.equal(userFromClaims({ ...base, exp: NOW }, NOW), null);
  assert.equal(userFromClaims(base, NOW), null);
  assert.equal(userFromClaims({ ...base, exp: "1800003600" }, NOW), null);
  assert.equal(userFromClaims({ ...base, exp: Number.NaN }, NOW), null);
  assert.equal(userFromClaims({ ...base, exp: Number.POSITIVE_INFINITY }, NOW), null);
  assert.equal(userFromClaims({ ...base, exp: NOW + 1 }, NOW)?.id, "user-1");
});

test("userFromClaims rejects tokens that are not valid yet", () => {
  assert.equal(
    userFromClaims({ sub: "user-1", exp: NOW + 3600, nbf: NOW + 60 }, NOW),
    null,
  );
  assert.equal(
    userFromClaims({ sub: "user-1", exp: NOW + 3600, nbf: NOW + 5 }, NOW)?.id,
    "user-1",
  );
});

test("userFromClaims rejects anonymous sessions and malformed claims", () => {
  assert.equal(
    userFromClaims(
      { sub: "anon-1", exp: NOW + 3600, is_anonymous: true },
      NOW,
    ),
    null,
  );
  for (const claims of [null, undefined, "string", 42, [], true]) {
    assert.equal(userFromClaims(claims, NOW), null, JSON.stringify(claims));
  }
});

test("userFromClaims ignores a non-string email", () => {
  assert.deepEqual(
    userFromClaims({ sub: "user-1", email: 42, exp: NOW + 3600 }, NOW),
    { id: "user-1", email: null },
  );
});

test("isProtectedPathname matches /app and /wizard prefixes only", () => {
  for (const pathname of [
    "/app",
    "/app/",
    "/app/dashboard",
    "/app/dashboard/tasks",
    "/wizard",
    "/wizard/",
    "/wizard/step-1",
    "/wizard/../app",
    "/wizard/../wizard/step-2",
  ]) {
    assert.equal(isProtectedPathname(pathname), true, pathname);
  }
});

test("isProtectedPathname does not match public or lookalike routes", () => {
  for (const pathname of [
    "/",
    "/auth",
    "/auth/reset-password",
    "/api/copilotkit",
    "/application",
    "/wizardry",
    "/app-evil",
    "/App",
    "/wizard/../public",
    "app",
    "",
    "//app",
    "https://evil.example/app",
  ]) {
    assert.equal(isProtectedPathname(pathname), false, pathname);
  }
});

test("recovery/OTP amr is accepted for password changes", () => {
  assert.deepEqual([...RECOVERY_AMR_METHODS], ["otp", "recovery"]);
  for (const amr of [
    [{ method: "otp", timestamp: 1 }],
    [{ method: "recovery", timestamp: 1 }],
    [
      { method: "password", timestamp: 1 },
      { method: "otp", timestamp: 2 },
    ],
  ]) {
    assert.equal(hasRecoveryOrOtpAmr({ amr }), true, JSON.stringify(amr));
  }
});

test("password-only, missing and malformed amr claims fail closed", () => {
  for (const claims of [
    { amr: [{ method: "password", timestamp: 1 }] },
    { amr: [{ method: "oauth", timestamp: 1 }] },
    { amr: [{ method: "openid", timestamp: 1 }] },
    { amr: [] },
    { amr: [null] },
    { amr: [{ method: 42 }] },
    { amr: "otp" },
    {},
    { amr: undefined },
    { amr: [{ timestamp: 1 }] },
    null,
    undefined,
    "otp",
    ["otp"],
  ]) {
    assert.equal(hasRecoveryOrOtpAmr(claims), false, JSON.stringify(claims));
  }
});
