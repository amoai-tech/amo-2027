/**
 * Approved project snapshot fixtures (projects, phases, tasks).
 */
import { id, FIXED_APPROVED, type Loose } from "./common.mts";
import { makeRestaurantReviewSnapshot } from "./strategy.mts";

export function makeProjectPhases(): Loose[] {
  return [
    {
      id: id(1001),
      position: 1,
      title: "Discovery and handoff setup",
      targetDate: "2027-01-15",
      status: "in_progress",
      serviceIds: ["whatsapp-inquiry-triage"],
      tasks: [
        {
          id: id(1011),
          position: 1,
          title: "Confirm business hours and handoff owner",
          status: "done",
          dueDate: "2026-12-24",
          completedAt: "2026-12-23T16:00:00.000Z",
        },
        {
          id: id(1012),
          position: 2,
          title: "Connect WhatsApp Business number",
          status: "todo",
          dueDate: "2026-12-27",
          completedAt: null,
        },
      ],
    },
    {
      id: id(1002),
      position: 2,
      title: "Launch triage and review",
      targetDate: "2027-02-05",
      status: "planned",
      serviceIds: ["whatsapp-inquiry-triage"],
      tasks: [
        {
          id: id(1021),
          position: 1,
          title: "Review FAQ and routing draft",
          status: "done",
          dueDate: "2026-12-22",
          completedAt: "2026-12-22T14:59:00.000Z",
        },
        {
          id: id(1022),
          position: 2,
          title: "Go live with triage and test escalation",
          status: "todo",
          dueDate: "2027-01-20",
          completedAt: null,
        },
      ],
    },
  ];
}

export function makeApprovedProject(overrides: Loose = {}): Loose {
  return {
    schemaVersion: 1,
    id: id(950),
    sourceSessionId: id(900),
    sourceRevision: 3,
    name: "Maple & Ember Kitchen - WhatsApp triage plan",
    status: "active",
    approvedAt: FIXED_APPROVED,
    approvedBrief: makeRestaurantReviewSnapshot(),
    phases: makeProjectPhases(),
    ...overrides,
  };
}
