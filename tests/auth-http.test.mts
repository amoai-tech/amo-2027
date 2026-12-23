import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isSameOriginRequest,
  isValidEmail,
  isValidPassword,
  normalizeEmail,
  readFormText,
  readPassword,
  resolveSiteOrigin,
} from "../src/lib/auth/http.ts";

const REQUEST_URL = "http://localhost:3000/auth/actions/sign-in";

function post(headers: Record<string, string> = {}): Request {
  return new Request(REQUEST_URL, { method: "POST", headers });
}

test("same-origin POSTs are allowed", () => {
  assert.equal(isSameOriginRequest(post()), true);
  assert.equal(isSameOriginRequest(post({ origin: "http://localhost:3000" })), true);
  assert.equal(
    isSameOriginRequest(
      post({ origin: "http://localhost:3000", "sec-fetch-site": "same-origin" }),
    ),
    true,
  );
  assert.equal(
    isSameOriginRequest(post({ "sec-fetch-site": "none" })),
    true,
  );
});

test("cross-site, opaque and malformed origins are rejected", () => {
  for (const headers of [
    { origin: "https://evil.example" },
    { origin: "http://localhost:3001" },
    { origin: "https://localhost:3000" },
    { origin: "null" },
    { origin: "not a url" },
    { origin: "http://localhost:3000", "sec-fetch-site": "cross-site" },
    { "sec-fetch-site": "same-site" },
    { origin: "http://localhost:3000", "sec-fetch-site": "cross-site" },
  ]) {
    assert.equal(isSameOriginRequest(post(headers)), false, JSON.stringify(headers));
  }
});

test("readFormText trims and rejects empty values; readPassword keeps password verbatim", () => {
  const form = new FormData();
  form.set("email", "  User@Example.com  ");
  form.set("password", "  secret pass  ");
  form.set("blank", "   ");
  form.set("missing", "");

  assert.equal(readFormText(form, "email"), "User@Example.com");
  assert.equal(readFormText(form, "blank"), null);
  assert.equal(readFormText(form, "missing"), null);
  assert.equal(readFormText(form, "absent"), null);
  assert.equal(readPassword(form, "password"), "  secret pass  ");
  assert.equal(readPassword(form, "blank"), "   ");
  assert.equal(readPassword(form, "missing"), null);
  assert.equal(readPassword(form, "absent"), null);
});

test("email and password validation", () => {
  assert.equal(normalizeEmail("  User@Example.COM "), "user@example.com");
  for (const email of [
    "a@example.invalid",
    "user+tag@example.com",
    "first.last@sub.example.co",
  ]) {
    assert.equal(isValidEmail(email), true, email);
  }
  for (const email of [
    "",
    "not-an-email",
    "a@b",
    "a@b.",
    "a b@example.com",
    "@example.com",
    "a@example.com\n",
    `${"a".repeat(320)}@example.com`,
  ]) {
    assert.equal(isValidEmail(email), false, JSON.stringify(email));
  }

  assert.equal(isValidPassword("12345"), false);
  assert.equal(isValidPassword("123456"), true);
  assert.equal(isValidPassword("x".repeat(200)), true);
  assert.equal(isValidPassword("x".repeat(201)), false);
});

test("resolveSiteOrigin prefers a valid NEXT_PUBLIC_SITE_URL and falls back to the request origin", () => {
  const request = new Request("http://127.0.0.1:3000/auth", { method: "GET" });
  const previous = process.env.NEXT_PUBLIC_SITE_URL;

  try {
    process.env.NEXT_PUBLIC_SITE_URL = "https://preview.example/some/path";
    assert.equal(resolveSiteOrigin(request), "https://preview.example");

    process.env.NEXT_PUBLIC_SITE_URL = "http://localhost:3000";
    assert.equal(resolveSiteOrigin(request), "http://localhost:3000");

    delete process.env.NEXT_PUBLIC_SITE_URL;
    assert.equal(resolveSiteOrigin(request), "http://127.0.0.1:3000");

    process.env.NEXT_PUBLIC_SITE_URL = "ftp://files.example";
    assert.equal(resolveSiteOrigin(request), "http://127.0.0.1:3000");

    process.env.NEXT_PUBLIC_SITE_URL = "not a url";
    assert.equal(resolveSiteOrigin(request), "http://127.0.0.1:3000");
  } finally {
    if (previous === undefined) {
      delete process.env.NEXT_PUBLIC_SITE_URL;
    } else {
      process.env.NEXT_PUBLIC_SITE_URL = previous;
    }
  }
});
