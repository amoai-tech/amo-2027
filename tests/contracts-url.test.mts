/**
 * AMO-74 contract tests — Public URL policy tests for evidence and company websites.
 *
 * Offline and deterministic; run with `npm test` (tsx --test tests/*.test.mts).
 */
import { test } from "node:test";
import {
  businessProfileSchema,
} from "../src/lib/contracts/index.ts";
import { expectValid, expectInvalid, FIXED_EVIDENCE } from "./fixtures/contracts/common.mts";
import { makeRestaurantProfile } from "./fixtures/contracts/profiles.mts";

test("public evidence and website URLs reject private, credentialed and non-http destinations", () => {
  const badUrls = [
    "http://localhost:3000/menu",
    "https://127.0.0.1/menu",
    "https://10.0.0.5/menu",
    "https://192.168.1.10/menu",
    "https://172.16.0.1/menu",
    "https://169.254.169.254/latest/meta-data",
    "https://100.64.0.1/menu",
    "https://user:pass@mapleember.example.com/menu",
    "ftp://mapleember.example.com/menu",
    "javascript:alert(1)",
    "https://intranet/menu",
    "http://[::1]/menu",
    "http://[::ffff:127.0.0.1]/menu",
    "http://[::127.0.0.1]/menu",
    "http://[64:ff9b::127.0.0.1]/menu",
  ];
  for (const badUrl of badUrls) {
    const profile = makeRestaurantProfile();
    profile.evidence = [{ field: "offerings", sourceUrl: badUrl, retrievedAt: FIXED_EVIDENCE, classification: "observed" }];
    expectInvalid(businessProfileSchema, profile, `bad evidence url ${badUrl}`, "sourceUrl");

    const badWebsite = makeRestaurantProfile();
    badWebsite.company.website = badUrl;
    expectInvalid(businessProfileSchema, badWebsite, `bad website url ${badUrl}`, "website");
  }

  const noWebsite = makeRestaurantProfile();
  noWebsite.company.website = null;
  expectValid(businessProfileSchema, noWebsite, "null website allowed");

  const offsetTimestamp = makeRestaurantProfile();
  offsetTimestamp.evidence[0].retrievedAt = "2026-12-22T09:50:00-05:00";
  expectValid(businessProfileSchema, offsetTimestamp, "offset timestamp evidence");
});
