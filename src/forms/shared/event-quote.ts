import { opts, text, US_STATES } from "@/lib/forms/helpers";
import type { Field, FormValues } from "@/lib/forms/types";

/**
 * Shared by the two sport event forms (AIS and martial arts branding): Additional Insureds as on the
 * LARP and fitness forms (only #1 at first, "+ Add Another", separate address fields, no email, three
 * unticked endorsements with the $100 fees as requests for review) and the quote-request
 * acknowledgment. The older questions (a one-line address, a free-text relationship, a fixed
 * "Insured #02") still show on applications that answered them.
 */

export const AI_MAX = 10;
export const AI_COUNT = "ai_count";

export const EVENT_RELATIONSHIPS = opts(
  "L - Landlord",
  "V - Venue",
  "E - Event Operator",
  "S - Sponsor",
  "G - Governmental Agency",
  "O - Other (include details)",
);

export const ENDORSEMENTS = opts(
  "Additional Insured Endorsement Page / CG2026",
  "Primary and Non-Contributory – Additional $100",
  "Waiver of Subrogation – Additional $100",
);

/** Entry n: #1 shows at first, the next ones after "+ Add Another Additional Insured". */
export function eventAdditionalInsured(n: number): Field[] {
  const p = `ai_${n}`;
  // Earlier applications have no count: their filled entries still show.
  const shown = (v: FormValues) => n === 1 || (v[AI_COUNT] === undefined ? Object.keys(v).some((k) => k.startsWith(`${p}_`) && !!v[k]) : Number(v[AI_COUNT]) >= n);
  const had = (id: string) => (v: FormValues) => shown(v) && !!v[id];
  const isOther = (v: FormValues) => shown(v) && v[`${p}_relationship_type`] === "O - Other (include details)";
  return [
    { type: "content", id: `${p}_heading`, title: `Additional Insured #${n}`, variant: "subheading", showIf: shown, removes: { repeat: AI_COUNT, prefix: "ai_", entry: n } },
    text(`${p}_name`, "Full Legal Name", { showIf: shown }),
    // Earlier applications: the address in one field and a free-text relationship.
    text(`${p}_address`, "Insured Street Address (earlier applications)", { showIf: had(`${p}_address`) }),
    text(`${p}_relationship`, "Insured Relationship (earlier applications)", { showIf: had(`${p}_relationship`) }),
    text(`${p}_street`, "Street Address", { showIf: shown }),
    text(`${p}_city`, "City", { width: "third", showIf: shown }),
    { type: "select", id: `${p}_state`, label: "State", options: US_STATES, width: "third", showIf: shown },
    text(`${p}_zip`, "ZIP Code", { width: "third", showIf: shown }),
    { type: "select", id: `${p}_relationship_type`, label: "Relationship to Your Event", options: EVENT_RELATIONSHIPS, width: "half", showIf: shown },
    text(`${p}_relationship_details`, "Other relationship details", { required: true, width: "half", showIf: isOther }),
    {
      type: "checkboxes",
      id: `${p}_endorsements`,
      label: "Endorsements: select only if required by your venue, landlord, or contract.",
      options: ENDORSEMENTS,
      showIf: shown,
    },
  ];
}

export const eventAdditionalInsuredsFields = (): Field[] => [
  {
    type: "content",
    id: "ai_info",
    variant: "info",
    bodyStyle: "paragraphs",
    body: [
      "Additional Insureds are organizations or property owners added to your liability policy, such as a venue, landlord, event operator, sponsor, or parks and recreation district. Standard additional insureds are included at no additional cost.",
      "If your venue or contract requires additional insured status, enter its name and address exactly as requested and describe its relationship to your event. Please provide any special insurance requirements or requested wording.",
      "Primary and Non-Contributory and Waiver of Subrogation endorsements cost an additional $100 each, per additional insured. Select endorsements only if required. They are requests for our review: nothing is charged online, and any fees are included in your quote.",
      "If you have no additional insured requests at this time, you may skip this section and request additions later.",
    ],
  },
  ...Array.from({ length: AI_MAX }, (_, i) => eventAdditionalInsured(i + 1)).flat(),
  { type: "repeat", id: AI_COUNT, addLabel: "+ Add Another Additional Insured", prefix: "ai_", max: AI_MAX },
];

/** The "this is a quote request" box and its required acknowledgment, placed before the signature. */
export const quoteRequestFields = (): Field[] => [
  {
    type: "content",
    id: "quote_request",
    variant: "info",
    title: "This is a request for a quote",
    body: "Submitting this application is a request for a quote and does not bind coverage. Coverage begins only once Anthony Insurance Services confirms it. No payment is taken with this application: after we review it, we’ll email you your quote and payment instructions.",
  },
  {
    type: "checkboxes",
    id: "quote_request_acknowledged",
    label: "Acknowledgment",
    options: opts("I understand this application is a request for a quote and does not bind coverage."),
    required: true,
  },
];
