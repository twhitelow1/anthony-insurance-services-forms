import { describe, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => [] as { to: string | string[]; subject: string }[]);
vi.mock("@/lib/mail", async (orig) => ({
  ...(await orig<typeof import("@/lib/mail")>()),
  sendMail: async (m: { to: string | string[]; subject: string }) => void sent.push(m),
}));

import { sportEventApplication as sport } from "./sport-event-application";
import { martialArtsEventApplication as martial } from "./martial-arts-event-application";
import { answerSections } from "@/lib/forms/flatten";
import { isInputField, type FormDefinition, type FormValues } from "@/lib/forms/types";
import { isVisible, pruneValues, validateSection } from "@/lib/forms/validate";
import { createApplication, getEvents } from "@/lib/applications/repo";
import { onApplicationSubmitted } from "@/lib/applications/pipeline";

const section = (form: FormDefinition, id: string) => form.sections.find((s) => s.id === id)!;
const visibleIds = (form: FormDefinition, values: FormValues) =>
  section(form, "additional_insured").fields.filter((f) => isInputField(f) && isVisible(f, values)).map((f) => f.id);

describe.each([
  ["AIS sport event", sport],
  ["martial arts event", martial],
])("%s: quote request with LARP-style Additional Insureds", (_, form) => {
  it("has no payment step and no payment or premium questions", () => {
    expect(form.sections.map((s) => s.title.toLowerCase()).join(" ")).not.toMatch(/payment/);
    const ids = form.sections.flatMap((s) => s.fields.map((f) => f.id)).join(" ");
    expect(ids).not.toMatch(/payment|card|premium/);
  });

  it("shows only Additional Insured #1 until another is added, with no email, and is optional", () => {
    expect(visibleIds(form, {})).toEqual(["ai_1_name", "ai_1_street", "ai_1_city", "ai_1_state", "ai_1_zip", "ai_1_relationship_type", "ai_1_endorsements"]);
    expect(visibleIds(form, { ai_count: "2" })).toContain("ai_2_street");
    expect(visibleIds(form, { ai_count: "2" })).not.toContain("ai_3_name");
    expect(validateSection(section(form, "additional_insured"), {})).toEqual({});
    expect(section(form, "additional_insured").fields.some((f) => f.type === "repeat")).toBe(true);
  });

  it("offers the three endorsements unticked, with the $100 requests", () => {
    const f = section(form, "additional_insured").fields.find((x) => x.id === "ai_1_endorsements")!;
    expect("options" in f && f.options.map((o) => o.label)).toEqual([
      "Additional Insured Endorsement Page / CG2026",
      "Primary and Non-Contributory – Additional $100",
      "Waiver of Subrogation – Additional $100",
    ]);
    expect("defaultValue" in f ? f.defaultValue : undefined).toBeUndefined();
  });

  it("says a submission is a quote request, and requires that acknowledgment before signing", () => {
    const sig = section(form, "signature");
    const box = sig.fields.find((f) => f.id === "quote_request")!;
    expect(JSON.stringify(box)).toMatch(/request for a quote and does not bind coverage/);
    const ids = sig.fields.map((f) => f.id);
    expect(ids.indexOf("quote_request_acknowledged")).toBeLessThan(ids.indexOf("signature"));
    const errors = validateSection(sig, { how_did_you_hear: "Google", signature: "data:image/png;base64,x" });
    expect(Object.keys(errors)).toContain("quote_request_acknowledged");
  });

  it("keeps earlier applications' answers (one-line address, free-text relationship, a second insured)", () => {
    const old = { ai_1_name: "City Park", ai_1_address: "1 Park Ave", ai_1_relationship: "venue of event", ai_2_name: "School District" };
    expect(visibleIds(form, old)).toEqual(expect.arrayContaining(["ai_1_address", "ai_1_relationship", "ai_2_name"]));
    const text = JSON.stringify(answerSections(form, pruneValues(form, old)));
    expect(text).toContain("1 Park Ave");
    expect(text).toContain("venue of event");
    expect(text).toContain("School District");
  });
});

describe("test submissions", () => {
  it("never email the applicant (staff still get the [TEST] alert)", async () => {
    sent.length = 0;
    const values = { email: "real.client@example.com", first_name: "Real", last_name: "Client", legal_business_name: "Real Client Events" };
    const app = await createApplication(sport, values, { isTest: true });
    await onApplicationSubmitted(sport, app);
    expect(sent.flatMap((m) => [m.to].flat())).not.toContain("real.client@example.com");
    expect((await getEvents(app.id)).some((e) => /no confirmation email was sent to the applicant/.test(e.message ?? ""))).toBe(true);
  });

  it("a real submission does email the applicant", async () => {
    sent.length = 0;
    const values = { email: "real.client2@example.com", first_name: "Real", last_name: "Client", legal_business_name: "Real Client Events" };
    const app = await createApplication(sport, values, {});
    await onApplicationSubmitted(sport, app);
    expect(sent.flatMap((m) => [m.to].flat())).toContain("real.client2@example.com");
  });
});
