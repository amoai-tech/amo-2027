/**
 * AMO-74 contract tests — Business profile (step 1) contract tests: valid profiles, required fields, unknown keys, per-field confirmation/evidence.
 *
 * Offline and deterministic; run with `npm test` (tsx --test tests/*.test.mts).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  businessProfileSchema,
  confirmedBusinessProfileSchema,
  suggestedBusinessProfileSchema,
} from "../src/lib/contracts/index.ts";
import { expectValid, expectInvalid, id, FIXED_EVIDENCE, type Loose } from "./fixtures/contracts/common.mts";
import { makeRestaurantProfile, makeSuggestedProfile, makeRealEstateProfile } from "./fixtures/contracts/profiles.mts";

test("business profiles validate for restaurant and real-estate scenarios", () => {
  const restaurant = expectValid(businessProfileSchema, makeRestaurantProfile(), "restaurant profile");
  assert.equal(restaurant.company.name, "Maple & Ember Kitchen");
  assert.equal(restaurant.fieldConfirmation.companyName, "confirmed");
  assert.equal(restaurant.evidence[0].field, "offerings");
  expectValid(confirmedBusinessProfileSchema, makeRestaurantProfile(), "restaurant confirmed profile");

  const realEstate = expectValid(businessProfileSchema, makeRealEstateProfile(), "real-estate profile");
  assert.equal(realEstate.industry, "Residential real estate agency");
  expectValid(confirmedBusinessProfileSchema, makeRealEstateProfile(), "real-estate confirmed profile");

  const suggested = expectValid(suggestedBusinessProfileSchema, makeSuggestedProfile(), "suggested profile");
  assert.equal(suggested.fieldConfirmation.offerings, "suggested");
  assert.equal(suggested.industry, null);
  // The same suggestion may be saved as a draft answer while unconfirmed.
  expectValid(businessProfileSchema, makeSuggestedProfile(), "suggested profile in draft");
});

test("business profile rejects missing fields and unknown keys", () => {
  const missingIndustry: Loose = { ...makeRestaurantProfile() };
  delete missingIndustry.industry;
  expectInvalid(businessProfileSchema, missingIndustry, "missing industry", "industry");

  const missingCompany: Loose = { ...makeRestaurantProfile() };
  delete missingCompany.company;
  expectInvalid(businessProfileSchema, missingCompany, "missing company", "company");

  const missingConfirmation: Loose = { ...makeRestaurantProfile() };
  delete missingConfirmation.fieldConfirmation;
  expectInvalid(businessProfileSchema, missingConfirmation, "missing fieldConfirmation", "fieldConfirmation");

  expectInvalid(businessProfileSchema, { ...makeRestaurantProfile(), ownerId: id(1) }, "ownerId on profile", "ownerId");
  expectInvalid(businessProfileSchema, { ...makeRestaurantProfile(), owner_id: id(1) }, "owner_id on profile", "owner_id");
  expectInvalid(businessProfileSchema, { ...makeRestaurantProfile(), userId: id(1) }, "userId on profile", "userId");

  const unknownNested = makeRestaurantProfile();
  unknownNested.company.headcount = 42;
  expectInvalid(businessProfileSchema, unknownNested, "unknown nested company key", "headcount");

  const badVersion = { ...makeRestaurantProfile(), schemaVersion: 2 };
  expectInvalid(businessProfileSchema, badVersion, "unsupported profile version", "schemaVersion");
});

test("business profile enforces per-field confirmation, unknowns and per-field evidence", () => {
  const confirmedEmptyOfferings = makeRestaurantProfile();
  confirmedEmptyOfferings.offerings = [];
  expectInvalid(businessProfileSchema, confirmedEmptyOfferings, "confirmed empty offerings", "offerings");

  const unknownWithValue = makeRestaurantProfile();
  unknownWithValue.fieldConfirmation.geography = "unknown";
  expectInvalid(businessProfileSchema, unknownWithValue, "unknown geography with value", "geography");

  const unknownWithoutValue = makeRestaurantProfile();
  unknownWithoutValue.fieldConfirmation.geography = "unknown";
  unknownWithoutValue.geography = [];
  const unknownParsed = expectValid(businessProfileSchema, unknownWithoutValue, "unknown geography with empty list");
  assert.equal(unknownParsed.fieldConfirmation.geography, "unknown");

  const unknownIndustryWithValue = makeRestaurantProfile();
  unknownIndustryWithValue.fieldConfirmation.industry = "unknown";
  expectInvalid(businessProfileSchema, unknownIndustryWithValue, "unknown industry with value", "industry");

  const unknownIndustry = makeRestaurantProfile();
  unknownIndustry.fieldConfirmation.industry = "unknown";
  unknownIndustry.industry = null;
  expectValid(businessProfileSchema, unknownIndustry, "unknown industry null");

  const evidenceMissingField = makeRestaurantProfile();
  evidenceMissingField.evidence = [
    { sourceUrl: "https://mapleember.example.com/menu", retrievedAt: FIXED_EVIDENCE, classification: "observed" },
  ];
  expectInvalid(businessProfileSchema, evidenceMissingField, "profile evidence without field", "field");

  const evidenceBadField = makeRestaurantProfile();
  evidenceBadField.evidence = [
    { field: "headcount", sourceUrl: "https://mapleember.example.com/about", retrievedAt: FIXED_EVIDENCE, classification: "observed" },
  ];
  expectInvalid(businessProfileSchema, evidenceBadField, "profile evidence bad field", "headcount");

  const badClassification = makeRestaurantProfile();
  badClassification.evidence[0].classification = "guessed";
  expectInvalid(businessProfileSchema, badClassification, "invalid evidence classification", "classification");

  // Draft answers may keep suggested fields; approval cannot.
  const unconfirmed = makeRestaurantProfile();
  unconfirmed.fieldConfirmation.offerings = "suggested";
  expectValid(businessProfileSchema, unconfirmed, "draft keeps suggested field");
  expectInvalid(confirmedBusinessProfileSchema, unconfirmed, "confirmed rejects suggested field", "suggested");
  expectInvalid(suggestedBusinessProfileSchema, makeRestaurantProfile(), "suggestion rejects confirmed fields", "confirmed");

  const unknownCompany = makeRestaurantProfile();
  unknownCompany.fieldConfirmation.companyName = "unknown";
  unknownCompany.company.name = null;
  expectValid(businessProfileSchema, unknownCompany, "unknown company name draft");
  expectInvalid(confirmedBusinessProfileSchema, unknownCompany, "confirmed requires company name", "companyName");
});
