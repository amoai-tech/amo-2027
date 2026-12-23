/**
 * Restaurant and real-estate business profile + diagnostics fixtures (steps 1-2).
 */
import { FIXED_EVIDENCE, type Loose } from "./common.mts";

export function makeRestaurantProfile(): Loose {
  return {
    schemaVersion: 1,
    company: {
      name: "Maple & Ember Kitchen",
      website: "https://mapleember.example.com",
      description: "Neighbourhood restaurant in Halifax serving seasonal Canadian food.",
    },
    industry: "Full-service restaurant",
    offerings: ["Dine-in", "Weekend brunch", "Catering"],
    segments: ["Local diners", "Small event hosts"],
    geography: ["Halifax, Nova Scotia"],
    objectives: ["Reduce missed reservation calls", "Answer routine menu questions faster"],
    unknowns: ["Current monthly enquiry volume", "Front-of-house team size"],
    evidence: [
      {
        field: "offerings",
        sourceUrl: "https://mapleember.example.com/menu",
        retrievedAt: FIXED_EVIDENCE,
        classification: "observed",
        quote: "Dine-in, brunch and catering menus",
      },
      {
        field: "segments",
        sourceUrl: "https://mapleember.example.com/catering",
        retrievedAt: "2026-12-22T14:51:00.000Z",
        classification: "inferred",
        quote: "Catering for small events",
      },
    ],
    fieldConfirmation: {
      companyName: "confirmed",
      industry: "confirmed",
      offerings: "confirmed",
      segments: "confirmed",
      geography: "confirmed",
      objectives: "confirmed",
    },
  };
}

export function makeSuggestedProfile(): Loose {
  return {
    schemaVersion: 1,
    company: {
      name: "Maple & Ember Kitchen",
      website: "https://mapleember.example.com",
      description: "Neighbourhood restaurant in Halifax serving seasonal Canadian food.",
    },
    industry: null,
    offerings: ["Dine-in", "Weekend brunch", "Catering"],
    segments: [],
    geography: ["Halifax, Nova Scotia"],
    objectives: [],
    unknowns: ["Cuisine detail", "Customer segments"],
    evidence: [
      {
        field: "offerings",
        sourceUrl: "https://mapleember.example.com/menu",
        retrievedAt: FIXED_EVIDENCE,
        classification: "observed",
        quote: "Dine-in, brunch and catering menus",
      },
    ],
    fieldConfirmation: {
      companyName: "suggested",
      industry: "unknown",
      offerings: "suggested",
      segments: "unknown",
      geography: "suggested",
      objectives: "unknown",
    },
  };
}

export function makeRealEstateProfile(): Loose {
  return {
    schemaVersion: 1,
    company: {
      name: "Harbourview Realty",
      website: "https://harbourview.example.com",
      description: "Independent residential real-estate agency.",
    },
    industry: "Residential real estate agency",
    offerings: ["Home sales", "Buyer representation", "Property management"],
    segments: ["First-time buyers", "Relocation clients"],
    geography: ["Dartmouth, Nova Scotia", "Halifax, Nova Scotia"],
    objectives: ["Respond to every WhatsApp enquiry within an hour", "Qualify leads before booking viewings"],
    unknowns: ["Average deals per agent per month"],
    evidence: [
      {
        field: "offerings",
        sourceUrl: "https://harbourview.example.com/services",
        retrievedAt: "2026-12-22T14:40:00.000Z",
        classification: "observed",
      },
    ],
    fieldConfirmation: {
      companyName: "confirmed",
      industry: "confirmed",
      offerings: "confirmed",
      segments: "confirmed",
      geography: "confirmed",
      objectives: "confirmed",
    },
  };
}

export function makeRestaurantDiagnostics(): Loose {
  return {
    schemaVersion: 1,
    goals: ["Stop missing reservation enquiries", "Free up front-of-house staff time"],
    painPoints: ["Calls go unanswered during peak service", "Repeat menu questions by phone"],
    currentTools: ["Phone line", "Paper reservation book", "Instagram"],
    volume: { description: "Approximately 120 reservation enquiries per month", monthlyEnquiries: 120 },
    budget: { currency: "CAD", minMinor: 150000, maxMinor: 400000, notes: "CAD $1,500-$4,000 for the first phase" },
    constraints: ["No new point-of-sale system this quarter"],
    readiness: {
      level: "medium",
      dataMaturity: "low",
      teamCapacity: "medium",
      processClarity: "medium",
      budgetConfirmed: true,
      notes: "Owner can review drafts weekly.",
    },
    unknowns: ["Peak staff headcount"],
  };
}

export function makeRealEstateDiagnostics(): Loose {
  return {
    schemaVersion: 1,
    goals: ["Stop losing WhatsApp enquiries", "Qualify buyers before booking viewings"],
    painPoints: ["Enquiries arrive after hours and are missed", "Agents qualify leads manually"],
    currentTools: ["MLS listing portal", "WhatsApp Business", "Email"],
    volume: { description: "About 80 WhatsApp enquiries per month", monthlyEnquiries: 80, monthlyTransactions: 6 },
    budget: { currency: "CAD", minMinor: 500000, maxMinor: 1200000 },
    constraints: ["No CRM replacement this year"],
    readiness: { level: "high", dataMaturity: "medium", teamCapacity: "high", processClarity: "medium", budgetConfirmed: true },
    unknowns: ["Weekend coverage"],
  };
}
