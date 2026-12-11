import { describe, expect, it } from "vitest";
import { campClinicApplication as form, sessionDays } from "./camp-clinic-application";
import { answerSections } from "@/lib/forms/flatten";
import { isInputField, type FormValues } from "@/lib/forms/types";
import { isVisible, pruneValues, validateForm, validateSection } from "@/lib/forms/validate";
import { splitLinks, plainText } from "@/lib/forms/links";
import { isResourceTarget } from "@/lib/resources";

const section = (id: string) => form.sections.find((s) => s.id === id)!;
const ids = (id: string, v: FormValues) => section(id).fields.filter((f) => isInputField(f) && isVisible(f, v)).map((f) => f.id);
const allIds = form.sections.flatMap((s) => s.fields.map((f) => f.id));

describe("Camp/Clinic: page 1", () => {
  it("has no Country field and a Mailing Address heading", () => {
    expect(allIds).not.toContain("mailing_country");
    expect(section("policyholder").fields.find((f) => f.id === "address_heading")).toMatchObject({ title: "Mailing Address" });
  });
});

describe("Camp/Clinic: sessions", () => {
  it("counts calendar days inclusively, and refuses an end before the start", () => {
    expect(sessionDays("2027-06-01", "2027-06-01")).toBe(1);
    expect(sessionDays("2027-06-01", "2027-06-05")).toBe(5);
    expect(sessionDays("2027-02-27", "2027-03-02")).toBe(4);
    expect(sessionDays("2027-06-05", "2027-06-01")).toBeNull();
  });

  it("labels the dates, drops Duration, and asks whether the dates are consecutive", () => {
    const v = ids("coverage", {});
    expect(v).toEqual(expect.arrayContaining(["session_1_start", "session_1_end", "session_1_consecutive"]));
    expect(v).not.toContain("session_1_duration");
    const start = section("coverage").fields.find((f) => f.id === "session_1_start")!;
    expect("label" in start && start.label).toBe("Camp/Clinic Start Date");
  });

  it("Yes works out the days; No asks for them (with the tooltip), up to the session's calendar days", () => {
    const base = { session_1_start: "2027-06-01", session_1_end: "2027-06-05" };
    const yes = pruneValues(form, { ...base, session_1_consecutive: "Yes" });
    expect(yes.session_1_days).toBe("5");
    expect(ids("coverage", { ...base, session_1_consecutive: "Yes" })).not.toContain("session_1_days_needed");
    const no = { ...base, session_1_consecutive: "No" };
    const f = section("coverage").fields.find((x) => x.id === "session_1_days_needed")!;
    expect("tooltip" in f && f.tooltip).toMatch(/within the camp\/clinic session dates/);
    expect(validateSection(section("coverage"), { ...no, session_1_days_needed: "6" }).session_1_days_needed).toMatch(/more than 5 days/);
    expect(validateSection(section("coverage"), { ...no, session_1_days_needed: "3" }).session_1_days_needed).toBeUndefined();
    expect(validateSection(section("coverage"), no).session_1_days_needed).toBeDefined();
  });

  it("won't take an end date before the start date", () => {
    const errs = validateSection(section("coverage"), { session_1_start: "2027-06-05", session_1_end: "2027-06-01" });
    expect(errs.session_1_end).toMatch(/before the start date/);
  });

  it("repeats every session's fields and logic on their own", () => {
    const v = {
      session_count: "2",
      session_1_start: "2027-06-01", session_1_end: "2027-06-03", session_1_consecutive: "Yes",
      session_2_start: "2027-07-01", session_2_end: "2027-07-10", session_2_consecutive: "No", session_2_days_needed: "4",
    };
    const shown = ids("coverage", v);
    expect(shown).toEqual(expect.arrayContaining(["session_2_start", "session_2_days_needed", "session_1_days"]));
    expect(shown).not.toContain("session_2_days");
    expect(shown).not.toContain("session_3_start");
    const kept = pruneValues(form, v);
    expect(kept).toMatchObject({ session_1_days: "3", session_2_days_needed: "4" });
  });

  it("puts the eligibility notices first on their page, as headed paragraphs", () => {
    const fields = section("coverage").fields;
    expect(fields[0]).toMatchObject({ id: "prior_approval_notice", title: "PLEASE NOTE – ACTIVITIES REQUIRING PRIOR APPROVAL:" });
    expect(fields[1]).toMatchObject({ id: "ineligible_notice", title: "PLEASE NOTE – INELIGIBLE ACTIVITIES:" });
    expect(typeof (fields[0] as { body: unknown }).body).toBe("string");
  });

  it("still shows an older application's single date and duration", () => {
    const old = { session_count: "1", session_1_name: "Summer", session_1_date: "2025-06-01", session_1_duration: "5 days" };
    const text = JSON.stringify(answerSections(form, old));
    expect(text).toContain("5 days");
    expect(text).toContain("2025-06-01");
  });
});

describe("Camp/Clinic: waiver and risk management links", () => {
  it("link to the branded resource pages, opening the right brand, with no raw URLs", () => {
    const hints = section("liability").fields.map((f) => ("hint" in f ? f.hint ?? "" : "")).join(" ");
    expect(hints).not.toMatch(/wp-content|https?:\/\//);
    const hintOf = (id: string) => { const f = section("liability").fields.find((x) => x.id === id)!; return "hint" in f ? (f.hint ?? "") : ""; };
    const waiver = splitLinks(hintOf("waiver_system"), "masi");
    expect(waiver).toContainEqual({ text: "Sample Liability Waiver & Waiver Creation Guide", href: "/resources/waiver?brand=masi" });
    const risk = splitLinks(hintOf("risk_management_plan"), "ais");
    expect(risk).toContainEqual({ text: "Guide to Risk Management", href: "/resources/risk-management?brand=ais" });
    expect(plainText("View our [Guide](/resources/x) now")).toBe("View our Guide now");
    expect(isResourceTarget("resource:waiver:masi")).toBe(true);
    expect(isResourceTarget("resource:nope")).toBe(false);
  });
});

describe("Camp/Clinic: Additional Insureds", () => {
  it("asks first, and shows the fields only after Yes", () => {
    expect(ids("additional_insured", {})).toEqual(["ai_needed"]);
    expect(ids("additional_insured", { ai_needed: "No" })).toEqual(["ai_needed"]);
    const yes = ids("additional_insured", { ai_needed: "Yes" });
    expect(yes).toEqual(expect.arrayContaining(["ai_1_name", "ai_1_street", "ai_1_city", "ai_1_state", "ai_1_zip", "ai_1_relationship_type", "ai_1_endorsements"]));
    expect(yes).not.toContain("ai_1_email");
    expect(ids("additional_insured", { ai_needed: "Yes", ai_count: "2" })).toContain("ai_2_name");
  });

  it("requires the insured's details after Yes, and details for Other", () => {
    const errs = validateSection(section("additional_insured"), { ai_needed: "Yes", ai_1_relationship_type: "Other – Please Specify" });
    expect(Object.keys(errs)).toEqual(expect.arrayContaining(["ai_1_name", "ai_1_street", "ai_1_relationship_details"]));
    expect(validateSection(section("additional_insured"), { ai_needed: "No" })).toEqual({});
  });

  it("offers the relationship list and the three endorsements, with the guidance tooltip", () => {
    const f = section("additional_insured").fields;
    const rel = f.find((x) => x.id === "ai_1_relationship_type")!;
    expect("options" in rel && rel.options.map((o) => o.label)).toEqual([
      "Landlord / Property Owner",
      "Camp or Clinic Venue",
      "School / School District",
      "Sports Facility",
      "City / Municipality / Parks Department",
      "Sponsoring Organization",
      "Other – Please Specify",
    ]);
    const end = f.find((x) => x.id === "ai_1_endorsements")!;
    expect("options" in end && end.options.map((o) => o.label)).toEqual(["Standard Additional Insured", "Primary and Noncontributory (PNC)", "Waiver of Subrogation (WOS)"]);
    expect("tooltip" in end && end.tooltip).toMatch(/facility rental or contractual agreement/);
  });

  it("puts every insured on the application, and keeps older applications' insureds", () => {
    const v = pruneValues(form, {
      ai_needed: "Yes", ai_count: "2",
      ai_1_name: "Lincoln High School", ai_1_street: "1 School Rd", ai_1_city: "Denver", ai_1_state: "CO", ai_1_zip: "80202",
      ai_1_relationship_type: "School / School District", ai_1_endorsements: ["Primary and Noncontributory (PNC)"],
      ai_2_name: "Denver Parks", ai_2_street: "2 Park Ave", ai_2_city: "Denver", ai_2_state: "CO", ai_2_zip: "80202",
      ai_2_relationship_type: "City / Municipality / Parks Department", ai_2_endorsements: ["Waiver of Subrogation (WOS)"],
    });
    const text = JSON.stringify(answerSections(form, v));
    for (const s of ["Lincoln High School", "Denver Parks", "Primary and Noncontributory (PNC)", "Waiver of Subrogation (WOS)"]) expect(text).toContain(s);
    const old = JSON.stringify(answerSections(form, pruneValues(form, { ai_1_name: "Old Gym", ai_1_address: "9 Main", ai_1_relationship: "venue", ai_2_name: "Old Park" })));
    for (const s of ["Old Gym", "9 Main", "venue", "Old Park"]) expect(old).toContain(s);
  });
});

describe("Camp/Clinic: coverages, order and terms", () => {
  it("drops equipment coverage, and adds the HNOA and abuse tooltips", () => {
    expect(JSON.stringify(form).toLowerCase()).not.toMatch(/equipment coverage is available|equipment_coverage/);
    const f = section("coverage_selections").fields;
    expect(f.find((x) => x.id === "hnoa_coverage")).toMatchObject({ tooltip: expect.stringMatching(/rented, hired or personally owned vehicles/) });
    expect(f.find((x) => x.id === "sexual_abuse_coverage")).toMatchObject({ tooltip: expect.stringMatching(/working with minors/) });
  });

  it("ends with Additional Information, then the Terms and Conditions", () => {
    expect(form.sections.slice(-2).map((s) => s.title)).toEqual(["Additional Information", "Terms and Conditions"]);
    expect(section("additional_info").fields.map((f) => f.id)).toEqual(["how_did_you_hear"]);
  });

  it("states that contents and equipment aren't covered, and requires accepting the terms", () => {
    const terms = section("signature");
    expect(JSON.stringify(terms)).toMatch(/business personal property, contents and equipment is not included/);
    expect(Object.keys(validateSection(terms, { signature: "data:image/png;base64,x" }))).toContain("terms_acknowledged");
  });

  it("a complete application passes", () => {
    const v = {
      legal_business_name: "Summit Camps", first_name: "A", last_name: "B", phone: "5555550100", email: "a@example.com",
      mailing_address: "1 Main", mailing_city: "Denver", mailing_state: "CO", mailing_postal_code: "80202",
      camp_name: "Summer Hoops", requested_effective_date: "2027-06-01", desired_expiration_date: "2027-08-01",
      non_sport_activities: "Crafts", sport_activities: "Basketball",
      session_count: "1", session_1_name: "Week 1", session_1_start: "2027-06-01", session_1_end: "2027-06-05", session_1_consecutive: "Yes",
      session_1_youth: "40", session_1_adult: "5", overnight_participants: "No",
      waiver_system: "Yes", risk_management_plan: "Yes", prior_cancelled: "No", liability_limit: "$1 Million", accident_medical_limit: "$10,000.00",
      ai_needed: "No", how_did_you_hear: "Google", terms_acknowledged: ["I have read and accept the Terms and Conditions above, including the Contents and Equipment Coverage statement."],
      signature: "data:image/png;base64,x",
    };
    expect(validateForm(form, pruneValues(form, v))).toEqual({});
  });
});
