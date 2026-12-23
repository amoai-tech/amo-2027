import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ALLOWED_NEXT_PATHS,
  authErrorPagePath,
  authErrorPath,
  authLoginPath,
  isSafeNextPath,
  safeNextPath,
} from "../src/lib/auth/redirect.ts";

test("allowlist contains only app, wizard and reset-password", () => {
  assert.deepEqual(
    [...ALLOWED_NEXT_PATHS],
    ["/app", "/wizard", "/auth/reset-password"],
  );
});

test("safeNextPath accepts allowlisted relative paths and preserves query/hash", () => {
  const cases: Array<[string, string]> = [
    ["/app", "/app"],
    ["/app/", "/app/"],
    ["/app/dashboard", "/app/dashboard"],
    ["/app/dashboard?tab=roadmap#tasks", "/app/dashboard?tab=roadmap#tasks"],
    ["/wizard", "/wizard"],
    ["/wizard?step=2", "/wizard?step=2"],
    ["/auth/reset-password", "/auth/reset-password"],
    ["/auth/reset-password?next=%2Fapp", "/auth/reset-password?next=%2Fapp"],
  ];

  for (const [input, expected] of cases) {
    assert.equal(isSafeNextPath(input), true, input);
    assert.equal(safeNextPath(input), expected, input);
  }
});

test("safeNextPath rejects external, protocol-relative and malformed redirects", () => {
  const rejected: unknown[] = [
    "https://evil.example",
    "http://evil.example/app",
    "https://evil.example/app?x=/app",
    "https://evil.example#/app",
    "http://localhost:3000/app",
    "https://localhost/app",
    "//evil.example",
    "///evil.example",
    "/\\evil.example",
    "\\\\evil.example",
    "javascript:alert(1)",
    "javascript:alert(1)//",
    "data:text/html,<script>alert(1)</script>",
    "/app/../evil",
    "/app/%2e%2e/evil",
    "/application",
    "/wizardry",
    "/app-evil",
    "/auth",
    "/auth/forgot-password",
    "/auth/reset-password/extra",
    "/api/copilotkit",
    "/",
    "",
    " ",
    " //evil.example",
    "app",
    ".",
    "..",
    "/app\n",
    "/app\r\nLocation: https://evil.example",
    "/app\\@evil.example",
    "/%2f%2fevil.example",
    null,
    undefined,
    42,
    {},
    ["/app"],
  ];

  for (const input of rejected) {
    assert.equal(isSafeNextPath(input), false, JSON.stringify(input));
    assert.equal(safeNextPath(input), "/app", JSON.stringify(input));
  }
});

test("safeNextPath normalizes dot segments within the allowlist, never outside it", () => {
  assert.equal(safeNextPath("/wizard/../app"), "/app");
  assert.equal(safeNextPath("/app/../wizard"), "/wizard");
  assert.equal(safeNextPath("/app/../evil"), "/app");
  assert.equal(safeNextPath("/auth/reset-password/../.."), "/app");
});

test("safeNextPath falls back when the fallback itself is unsafe", () => {
  assert.equal(safeNextPath("https://evil.example", "/wizard"), "/wizard");
  assert.equal(safeNextPath("https://evil.example", "https://evil.example"), "/app");
  assert.equal(safeNextPath("https://evil.example", "/evil"), "/app");
  assert.equal(safeNextPath("/app", "https://evil.example"), "/app");
});

test("authLoginPath encodes the safe next path", () => {
  assert.equal(authLoginPath("/app"), "/auth?next=%2Fapp");
  assert.equal(authLoginPath("/wizard?step=1"), "/auth?next=%2Fwizard%3Fstep%3D1");
  assert.equal(
    authLoginPath("/wizard?step=1&x=2"),
    "/auth?next=%2Fwizard%3Fstep%3D1%26x%3D2",
  );
  assert.equal(authLoginPath("https://evil.example"), "/auth?next=%2Fapp");
  assert.equal(authLoginPath(undefined), "/auth?next=%2Fapp");
});

test("authErrorPath keeps the error code and sanitizes next", () => {
  assert.equal(
    authErrorPath("invalid_credentials", "/wizard"),
    "/auth?error=invalid_credentials&next=%2Fwizard",
  );
  assert.equal(
    authErrorPath("invalid_credentials", "https://evil.example"),
    "/auth?error=invalid_credentials&next=%2Fapp",
  );
  assert.equal(
    authErrorPath("invalid_input", "//evil.example"),
    "/auth?error=invalid_input&next=%2Fapp",
  );
});

test("authErrorPagePath encodes the reason and stays on the public error page", () => {
  assert.equal(
    authErrorPagePath("link_expired"),
    "/auth/auth-code-error?reason=link_expired",
  );
  assert.equal(
    authErrorPagePath("https://evil.example"),
    "/auth/auth-code-error?reason=https%3A%2F%2Fevil.example",
  );
});
