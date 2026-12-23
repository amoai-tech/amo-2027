import { test } from "node:test";
import assert from "node:assert/strict";
import {
  authErrorMessage,
  authErrorPageMessage,
  authNoticeMessage,
} from "../src/lib/auth/messages.ts";

test("known auth error codes map to fixed user-facing messages", () => {
  assert.match(authErrorMessage("invalid_credentials") ?? "", /Invalid email or password/);
  assert.match(authErrorMessage("not_configured") ?? "", /not configured/i);
  assert.match(authErrorMessage("rate_limited") ?? "", /Too many attempts/);
  assert.match(authErrorMessage("password_mismatch") ?? "", /do not match/);
});

test("unknown or non-string error codes never reflect input", () => {
  assert.equal(authErrorMessage("https://evil.example"), "Something went wrong. Try again.");
  assert.equal(authErrorMessage("<script>alert(1)</script>"), "Something went wrong. Try again.");
  assert.equal(authErrorMessage(""), null);
  assert.equal(authErrorMessage(null), null);
  assert.equal(authErrorMessage(["invalid_input"]), null);
});

test("notices map to fixed messages and unknown notices are ignored", () => {
  assert.match(authNoticeMessage("signed-out") ?? "", /signed out/i);
  assert.match(authNoticeMessage("check-email") ?? "", /Check your email/i);
  assert.equal(authNoticeMessage("https://evil.example"), null);
  assert.equal(authNoticeMessage(""), null);
  assert.equal(authNoticeMessage(undefined), null);
});

test("error page reasons map to fixed messages", () => {
  assert.match(authErrorPageMessage("link_expired"), /invalid, expired/i);
  assert.match(authErrorPageMessage("recovery_session_missing"), /session is missing or has expired/i);
  assert.match(authErrorPageMessage("recovery_required"), /password reset link/i);
  assert.match(authErrorPageMessage("not_configured"), /not configured/i);
  assert.match(authErrorPageMessage("https://evil.example"), /could not complete sign-in/i);
  assert.match(authErrorPageMessage(undefined), /could not complete sign-in/i);
});
