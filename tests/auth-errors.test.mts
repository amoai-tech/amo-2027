import { test } from "node:test";
import assert from "node:assert/strict";
import { mapSignInError } from "../src/lib/auth/errors.ts";
import { authErrorMessage } from "../src/lib/auth/messages.ts";

test("unconfirmed-email sign-in maps to its own code, not invalid credentials", () => {
  assert.equal(
    mapSignInError({ status: 400, code: "email_not_confirmed" }),
    "email_not_confirmed",
  );
  assert.equal(
    mapSignInError({ code: "email_not_confirmed" }),
    "email_not_confirmed",
  );
});

test("invalid credentials, rate limits and unknown errors keep their codes", () => {
  assert.equal(
    mapSignInError({ status: 400, code: "invalid_credentials" }),
    "invalid_credentials",
  );
  assert.equal(
    mapSignInError({ status: 400, code: "invalid_grant" }),
    "invalid_credentials",
  );
  assert.equal(mapSignInError({}), "invalid_credentials");
  assert.equal(mapSignInError(null), "invalid_credentials");
  assert.equal(mapSignInError(undefined), "invalid_credentials");
  // Rate limiting takes precedence over the error code.
  assert.equal(
    mapSignInError({ status: 429, code: "over_email_send_rate_limit" }),
    "rate_limited",
  );
  assert.equal(
    mapSignInError({ status: 429, code: "email_not_confirmed" }),
    "rate_limited",
  );
});

test("unconfirmed-email notice is distinct from invalid credentials and guides resend", () => {
  const unconfirmed = authErrorMessage("email_not_confirmed");
  const invalid = authErrorMessage("invalid_credentials");
  assert.ok(unconfirmed);
  assert.notEqual(unconfirmed, invalid);
  assert.match(unconfirmed, /not confirmed/i);
  assert.match(unconfirmed, /confirmation link/i);
  assert.doesNotMatch(unconfirmed, /invalid email or password/i);
});
