import { isYes, num, opts, text, US_STATES, yesNo } from "@/lib/forms/helpers";
import type { Field, FormDefinition, FormValues } from "@/lib/forms/types";

/**
 * Camp / Clinic Insurance Application.
 * Transcribed from the Lead Alchemist form okKpbcPIEgUykRJQy2QE
 * (older website version: anthonyinsuranceservices.com/forms/camp-clinic-insurance-application/).
 *
 * Answers are stored in the app's database. Only fields with `ghl.standard`
 * are copied to the Lead Alchemist contact.
 */

const SESSION_MAX = 10;
const SESSION_COUNT = "session_count";
const AI_MAX = 10;
const AI_COUNT = "ai_count";
const str = (v: FormValues[string]) => (typeof v === "string" ? v.trim() : "");

/** Calendar days from start to end, both included; null unless both are dates and end isn't before start. */
export function sessionDays(start: string, end: string): number | null {
  const a = Date.parse(`${start}T00:00:00Z`);
  const b = Date.parse(`${end}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) || Number.isNaN(a) || Number.isNaN(b) || b < a) return null;
  return Math.round((b - a) / 86_400_000) + 1;
}

/** Session n: #1 always; the next ones after "+ Add Another Session". Older applications picked a count from a list. */
function sessionFields(n: number): Field[] {
  const p = `session_${n}`;
  const shown = (v: FormValues) => n === 1 || Number(v[SESSION_COUNT] ?? 0) >= n;
  const had = (id: string) => (v: FormValues) => shown(v) && !!v[id];
  const days = (v: FormValues) => sessionDays(str(v[`${p}_start`]), str(v[`${p}_end`]));
  return [
    { type: "content", id: `${p}_heading`, title: `Camp / Clinic Session ${n}`, variant: "subheading", showIf: shown, removes: { repeat: SESSION_COUNT, prefix: "session_", entry: n } },
    text(`${p}_name`, "Camp / Clinic Session Name", { required: true, showIf: shown }),
    // Earlier applications: one date and a typed duration.
    { type: "date", id: `${p}_date`, label: "Date – Camp / Clinic (earlier applications)", showIf: had(`${p}_date`), width: "half" },
    text(`${p}_duration`, "Duration – Camp / Clinic Session (earlier applications)", { showIf: had(`${p}_duration`), width: "half" }),
    { type: "date", id: `${p}_start`, label: "Camp/Clinic Start Date", required: true, showIf: shown, width: "half" },
    {
      type: "date",
      id: `${p}_end`,
      label: "Camp/Clinic End Date",
      required: true,
      showIf: shown,
      width: "half",
      check: (end, v) => (str(v[`${p}_start`]) && end < str(v[`${p}_start`]) ? "The end date can't be before the start date." : null),
    },
    yesNo(`${p}_consecutive`, "Are the camp/clinic dates consecutive?", { showIf: shown }),
    text(`${p}_days`, "Number of Coverage Days", {
      showIf: (v) => shown(v) && v[`${p}_consecutive`] === "Yes",
      hint: "Worked out from the start and end dates, both days included.",
      width: "half",
      compute: (v) => {
        const d = days(v);
        return d ? String(d) : undefined;
      },
    }),
    num(`${p}_days_needed`, "Number of Days Coverage Is Needed", {
      required: true,
      min: 1,
      width: "half",
      showIf: (v) => shown(v) && v[`${p}_consecutive`] === "No",
      tooltip: "Enter the total number of days coverage is needed within the camp/clinic session dates provided.",
      check: (n, v) => {
        const d = days(v);
        return d !== null && Number(n) > d ? `Can't be more than ${d} day${d === 1 ? "" : "s"}, the calendar days from the start date to the end date.` : null;
      },
    }),
    num(`${p}_youth`, "Number of Youth Participants", { required: true, showIf: shown, width: "half" }),
    num(`${p}_adult`, "Number of Adult Participants", { required: true, showIf: shown, width: "half" }),
  ];
}

const AI_RELATIONSHIPS = opts(
  "Landlord / Property Owner",
  "Camp or Clinic Venue",
  "School / School District",
  "Sports Facility",
  "City / Municipality / Parks Department",
  "Sponsoring Organization",
  "Other – Please Specify",
);

/** Older applications (no Yes/No question) show the insureds they filled in. */
const hadInsureds = (v: FormValues) => Object.keys(v).some((k) => /^ai_\d+_/.test(k) && !!v[k]);
const wantsInsureds = (v: FormValues) => v.ai_needed === "Yes" || (v.ai_needed === undefined && hadInsureds(v));

/** Additional Insured n, shown after "Yes"; #1 first, the next after "+ Add Another Additional Insured". */
function additionalInsured(n: number): Field[] {
  const p = `ai_${n}`;
  const shown = (v: FormValues) =>
    wantsInsureds(v) && (n === 1 || (v[AI_COUNT] === undefined ? Object.keys(v).some((k) => k.startsWith(`${p}_`) && !!v[k]) : Number(v[AI_COUNT]) >= n));
  const had = (id: string) => (v: FormValues) => shown(v) && !!v[id];
  // After "Yes", every field; on an older application, the ones it filled in.
  const asked = (v: FormValues) => shown(v) && v.ai_needed === "Yes";
  const field = (id: string) => (v: FormValues) => asked(v) || had(id)(v);
  return [
    { type: "content", id: `${p}_heading`, title: `Additional Insured #${n}`, variant: "subheading", showIf: shown, removes: { repeat: AI_COUNT, prefix: "ai_", entry: n } },
    text(`${p}_name`, "Legal Name", { required: true, showIf: field(`${p}_name`) }),
    // Earlier applications: the address in one field and a typed relationship.
    text(`${p}_address`, "Insured Street Address (earlier applications)", { showIf: had(`${p}_address`) }),
    text(`${p}_relationship`, "Insured Relationship (earlier applications)", { showIf: had(`${p}_relationship`) }),
    text(`${p}_street`, "Mailing Address", { required: true, showIf: field(`${p}_street`) }),
    text(`${p}_city`, "City", { required: true, width: "third", showIf: field(`${p}_city`) }),
    { type: "select", id: `${p}_state`, label: "State", options: US_STATES, required: true, width: "third", showIf: field(`${p}_state`) },
    text(`${p}_zip`, "ZIP Code", { required: true, width: "third", showIf: field(`${p}_zip`) }),
    { type: "select", id: `${p}_relationship_type`, label: "Relationship", options: AI_RELATIONSHIPS, required: true, width: "half", showIf: asked },
    text(`${p}_relationship_details`, "Please specify the relationship", {
      required: true,
      width: "half",
      showIf: (v) => asked(v) && v[`${p}_relationship_type`] === "Other – Please Specify",
    }),
    {
      type: "checkboxes",
      id: `${p}_endorsements`,
      label: "Required Endorsements",
      options: opts("Standard Additional Insured", "Primary and Noncontributory (PNC)", "Waiver of Subrogation (WOS)"),
      tooltip: "Please refer to your facility rental or contractual agreement to determine which endorsements are required.",
      showIf: asked,
    },
  ];
}

export const campClinicApplication: FormDefinition = {
  slug: "camp-clinic-application",
  title: "Camp / Clinic Insurance Application",
  subtitle: "Liability and accident coverage for sports camps and clinics",
  tags: ["form:camp-clinic-application", "sports"],
  source: "Anthony Insurance Forms — Camp / Clinic Insurance Application",
  successMessage:
    "Thank you! Your application has been submitted. An Anthony Insurance Services agent will review it and reach out shortly.",
  sections: [
    {
      id: "policyholder",
      title: "Contact & Event Information",
      fields: [
        { type: "content", id: "policyholder_heading", variant: "subheading", title: "Policyholder Information" },
        text("legal_business_name", "Organization Name", {
          required: true,
          tooltip: "As it will appear on Policy Documents.",
          ghl: { standard: "companyName" },
        }),
        { type: "content", id: "contact_heading", variant: "subheading", title: "Contact Name" },
        text("first_name", "First Name", { required: true, width: "half", ghl: { standard: "firstName" } }),
        text("last_name", "Last Name", { required: true, width: "half", ghl: { standard: "lastName" } }),
        { type: "tel", id: "phone", label: "Phone", required: true, width: "half", ghl: { standard: "phone" } },
        { type: "email", id: "email", label: "Email", required: true, width: "half", ghl: { standard: "email" } },
        {
          type: "url",
          id: "website",
          label: "Organization / Event Website",
          placeholder: "www.example.com",
          ghl: { standard: "website" },
        },
        { type: "content", id: "address_heading", variant: "subheading", title: "Mailing Address" },
        text("mailing_address", "Street Address", { required: true, ghl: { standard: "address1" } }),
        text("mailing_city", "City", { required: true, width: "half", ghl: { standard: "city" } }),
        {
          type: "select",
          id: "mailing_state",
          label: "State",
          options: US_STATES,
          required: true,
          width: "half",
          ghl: { standard: "state" },
        },
        text("mailing_postal_code", "Postal Code", { required: true, width: "half", ghl: { standard: "postalCode" } }),
      ],
    },
    {
      id: "coverage",
      title: "Coverage Details",
      fields: [
        {
          type: "content",
          id: "prior_approval_notice",
          variant: "notice",
          title: "PLEASE NOTE – ACTIVITIES REQUIRING PRIOR APPROVAL:",
          body: "Before/After School Programs, Camps with Horseback Riding, Camps with Amusement Park or Water Park exposures, Sport Instruction Facilities & Adult Soccer Tournaments are excluded unless approved by the insurance carrier. Additional underwriting will apply.",
        },
        {
          type: "content",
          id: "ineligible_notice",
          variant: "notice",
          title: "PLEASE NOTE – INELIGIBLE ACTIVITIES:",
          body: "High Ropes Courses, Zip Lines, Trampolines, Mechanical Bulls, Rock Climbing, Firearms/Riflery, White Water Rafting, Gymnastics, Jet Skis, Motorized Boats, ATVs, Water Skiing/Boarding, Fire Dancing, Bungee Jumping and Activities outside of the U.S. are not eligible for coverage.",
        },
        text("camp_name", "Name of Camp / Clinic", { required: true }),
        {
          type: "date",
          id: "requested_effective_date",
          label: "Desired Effective Date",
          required: true,
          width: "half",
          tooltip: "Camp and Clinic session dates will be obtained later in the application process.",
        },
        { type: "date", id: "desired_expiration_date", label: "Desired Expiration Date", required: true, width: "half" },
        {
          type: "textarea",
          id: "non_sport_activities",
          label: "List all non-sport activities offered at camp/clinic:",
          required: true,
          hint: "Non-sports Only.",
        },
        {
          type: "textarea",
          id: "sport_activities",
          label: "List all sports activities to be covered at camp/clinic:",
          required: true,
          hint: "Sports Only.",
        },
        {
          type: "textarea",
          id: "typical_session",
          label: "Describe a typical camp session. What will the participants be doing during the covered camp/clinic?",
        },
        {
          type: "content",
          id: "sessions_heading",
          variant: "subheading",
          title: "Camp / Clinic Sessions",
          body: "Enter the details for each camp or clinic session separately.",
        },
        ...Array.from({ length: SESSION_MAX }, (_, i) => sessionFields(i + 1)).flat(),
        { type: "repeat", id: SESSION_COUNT, addLabel: "+ Add Another Session", prefix: "session_", max: SESSION_MAX },
        yesNo("overnight_participants", "Does your camp/clinic participants staying overnight?:", { required: false }),
        {
          type: "textarea",
          id: "overnight_description",
          label: "Please Describe",
          showIf: isYes("overnight_participants"),
        },
      ],
    },
    {
      id: "liability",
      title: "Liability Questionnaire",
      fields: [
        yesNo("waiver_system", "Do you utilize a waiver system?", {
          hint: "Need help creating a participant waiver? View our [Sample Liability Waiver & Waiver Creation Guide](/resources/waiver) for resources to help you develop a waiver for your camp or clinic.",
        }),
        yesNo("risk_management_plan", "Do you have a Risk Management Plan?", {
          hint: "Need help developing a risk management plan? View our [Guide to Risk Management](/resources/risk-management) for assistance developing written safety policies, procedures and emergency response plans for your camp or clinic.",
        }),
        yesNo("prior_cancelled", "Has prior coverage been cancelled or non-renewed?"),
        {
          type: "textarea",
          id: "prior_cancelled_details",
          label: "Please Describe the Cancellation or Non-Renewal",
          showIf: isYes("prior_cancelled"),
        },
        {
          type: "radio",
          id: "liability_limit",
          label: "Liability Insurance Limit Requested",
          options: opts("$1 Million", "$2 Million", "$3 Million", "$4 Million", "$5 Million"),
          required: true,
        },
        {
          type: "radio",
          id: "accident_medical_limit",
          label: "Accident Medical Limits Requested",
          options: opts("None", "$10,000.00", "$25,000.00", "$50,000.00", "$100,000.00"),
          required: true,
          hint: "A minimum accident limit of $10,000 is required if participant liability coverage is desired.",
        },
        {
          type: "checkboxes",
          id: "accident_medical_deductible",
          label: "Select Accidental Medical Deductible",
          options: opts("$100", "$250", "$500", "$1,000", "$2,500"),
          hint: "Check deductible option(s) you would like included in your quote.",
        },
      ],
    },
    {
      id: "additional_insured",
      title: "Additional Insureds",
      fields: [
        {
          type: "content",
          id: "ai_info",
          variant: "info",
          bodyStyle: "paragraphs",
          body: [
            "If your camp or clinic is being held at a rented facility, school, sports complex, park or other venue, you may be required to name the property owner, landlord, facility or sponsoring organization as an Additional Insured on your insurance policy.",
            "Please refer to your rental, facility use or contractual agreement for any specific insurance requirements, including required endorsements.",
            "We recommend listing any required Additional Insureds now so they can be included in your initial quote. You may also request Additional Insureds at a later date; however, additional premium may apply depending on the type of endorsement requested.",
          ],
        },
        {
          type: "radio",
          id: "ai_needed",
          label: "Do you need to name any Additional Insureds on your policy?",
          options: [
            { label: "Yes – I have a facility, venue, landlord or other organization that needs to be listed.", value: "Yes" },
            { label: "No – I do not need to list any Additional Insureds at this time.", value: "No" },
          ],
          stacked: true,
          required: true,
          // Older applications never answered it.
          showIf: (v) => v.ai_needed !== undefined || !hadInsureds(v),
        },
        ...Array.from({ length: AI_MAX }, (_, i) => additionalInsured(i + 1)).flat(),
        { type: "repeat", id: AI_COUNT, addLabel: "+ Add Another Additional Insured", prefix: "ai_", max: AI_MAX, showIf: (v) => v.ai_needed === "Yes" },
      ],
    },
    {
      id: "coverage_selections",
      title: "Coverage Selections",
      fields: [
        {
          type: "content",
          id: "optional_coverages_heading",
          variant: "subheading",
          title: "Optional Coverage's (Premiums are fully earned at inception)",
        },
        {
          type: "radio",
          id: "hnoa_coverage",
          label: "Hired and Non-Owned Automobile Liability Coverage.",
          tooltip:
            "Provides liability protection for your business arising from the use of rented, hired or personally owned vehicles used for camp or clinic business purposes. This may include employees using their personal vehicles to pick up supplies or run business-related errands. This coverage does not replace personal or commercial auto insurance or cover physical damage to vehicles. Coverage is subject to the applicable policy terms, conditions and exclusions.",
          options: opts(
            "None",
            "$150,000 Limit (additional premium = $225.00)",
            "$500,000 Limit (additional premium = $500.00)",
          ),
          hint: "$1,000,000.00 Hired and Non-Owned Automobile Liability Coverage is available but subject to additional underwriting. Please contact your agent if wishing to apply for coverage.",
        },
        {
          type: "radio",
          id: "sexual_abuse_coverage",
          label: "Sexual Abuse and Molestation Liability Coverage",
          tooltip:
            "Provides liability protection for your business against covered claims arising from alleged abuse or molestation. This coverage is particularly important for camps and clinics working with minors. Please review your facility rental, venue or contractual agreements for any required coverage limits. Coverage is subject to the applicable policy terms, conditions and exclusions.",
          options: opts("None", "$100,000 Limit (additional premium = $1,000.00)"),
        },
        {
          type: "radio",
          id: "medical_expense_benefit",
          label: "Medical Expense Benefit",
          options: opts("None", "$5,000 Limit (additional premium = $5,000)"),
          tooltip:
            "Medical Expense Coverage pays for costs incurred by an individual on your premise who is not an athletic participant (i.e. parent of child, postal service worker, etc.) regardless of who is at fault.",
        },
      ],
    },
    {
      id: "additional_info",
      title: "Additional Information",
      fields: [text("how_did_you_hear", "How did you hear about us?", { required: true })],
    },
    {
      id: "signature",
      title: "Terms and Conditions",
      fields: [
        {
          type: "content",
          id: "representations",
          variant: "notice",
          body: [
            "Any person who knowingly presents a false or fraudulent claim for payment of a loss or benefit or knowingly provides false information in an application for insurance may be guilty of a crime and may be subject to civil fines and criminal penalties. I certify that the above information is true and coverage is not in force until accepted by Anthony Insurance Services, Inc. Coverage is subject to the receipt of payment of the required premium by Anthony Insurance Services, Inc.",
            "Coverage will begin on the date of acceptance or on the date requested, whichever is later. I understand that the premium is fully earned upon policy inception.",
          ],
        },
        {
          type: "content",
          id: "equipment_statement",
          variant: "notice",
          title: "Contents and Equipment Coverage",
          body: "I understand that coverage for my organization's business personal property, contents and equipment is not included in the insurance coverage offered through this application.",
        },
        {
          type: "checkboxes",
          id: "terms_acknowledged",
          label: "Acknowledgment",
          options: opts("I have read and accept the Terms and Conditions above, including the Contents and Equipment Coverage statement."),
          required: true,
        },
        { type: "signature", id: "signature", label: "Authorized Electronic Signature", required: true },
      ],
    },
  ],
};
