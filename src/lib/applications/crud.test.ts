import { describe, expect, it, vi } from "vitest";
import { sportsFacilityApplication as form } from "@/forms/sports-facility-application";
import { pruneValues } from "@/lib/forms/validate";
import type { FormValues } from "@/lib/forms/types";
import { getSession, verify } from "@/lib/auth/session";
import { createApplicationPdf, createCarrierPdf, listDocuments, mainDocument } from "./documents";
import { receiptPath, RECEIPT_AUDIENCE } from "./receipt";
import {
  createApplication,
  deleteApplication,
  getApplication,
  getApplicant,
  getEvents,
  linkApplicantGhl,
  listApplicants,
  unlinkedApplicantEmails,
  searchApplications,
  updateAnswers,
} from "./repo";

const answers = (over: FormValues = {}): FormValues =>
  pruneValues(form, {
    first_name: "Pat",
    last_name: "Lee",
    email: `pat.${Math.random().toString(36).slice(2, 8)}@example.com`,
    legal_business_name: "Bounce Barn",
    mailing_state: "TX",
    business_entity: "LLC",
    has_trampolines: "No",
    signature: "data:image/png;base64,iVBORw0KGgo=",
    ...over,
  });

describe("applications CRUD", () => {
  it("edits answers, keeps the signature, re-indexes search and logs what changed", async () => {
    const app = await createApplication(form, answers(), {});
    const { signature: _sig, ...withoutSignature } = answers({ email: app.applicantEmail, legal_business_name: "Bounce Barn Two", has_trampolines: "Yes", trampoline_count: "3" });
    void _sig;
    const result = await updateAnswers(form, app.id, withoutSignature, "staff:amy@anthonyinsuranceservices.com");

    expect(result?.app.businessName).toBe("Bounce Barn Two");
    expect(result?.app.signature).toBe(app.signature);
    expect(result?.changed).toEqual(expect.arrayContaining(["Legal Business Name", "Do You Have Trampolines?", "Number of Trampolines"]));
    expect(result?.changed).not.toContain("Applicant's Signature");
    const [event] = await getEvents(app.id);
    expect(event.type).toBe("answers_edited");
    expect(event.actor).toBe("staff:amy@anthonyinsuranceservices.com");
    expect(event.clientVisible).toBe(false);
    expect((await searchApplications({ q: "Bounce Barn Two" })).map((a) => a.id)).toContain(app.id);
  });

  it("filters by a category's forms", async () => {
    const app = await createApplication(form, answers({ legal_business_name: "Category Barn" }), {});
    const facility = await searchApplications({ q: "Category Barn", forms: ["sports-facility-application", "boxing-gym-application"] });
    expect(facility.map((a) => a.id)).toContain(app.id);
    expect((await searchApplications({ q: "Category Barn", forms: ["larp-event-application"] })).map((a) => a.id)).not.toContain(app.id);
    expect(await searchApplications({ q: "Category Barn", forms: [] })).toEqual([]);
  });

  it("deletes an application with its documents and log", async () => {
    const app = await createApplication(form, answers(), {});
    await createApplicationPdf(form, app);
    expect((await deleteApplication(app.id))?.reference).toBe(app.reference);
    expect(await getApplication(app.id)).toBeUndefined();
    expect(await listDocuments(app.id)).toEqual([]);
    expect(await getEvents(app.id)).toEqual([]);
  });

  it("groups applications by applicant email", async () => {
    const email = `group.${Date.now()}@example.com`;
    await createApplication(form, answers({ email, legal_business_name: "First Gym" }), {});
    await createApplication(form, answers({ email: email.toUpperCase(), legal_business_name: "Second Gym" }), {});
    const [row] = await listApplicants({ q: email });
    expect(row).toMatchObject({ email, applications: 2 });
  });

  it("prefers the filled carrier application as the main PDF", async () => {
    const app = await createApplication(form, answers(), {});
    const summary = await createApplicationPdf(form, app);
    expect((await mainDocument(app.id))?.id).toBe(summary.id);
    const carrier = await createCarrierPdf(app);
    expect((await mainDocument(app.id))?.id).toBe(carrier?.doc.id);
  });

  it("receipt links only work for their own audience", async () => {
    const path = await receiptPath("11111111-2222-3333-4444-555555555555");
    const token = path.replace("/receipt/", "");
    expect(await verify<{ aid: string }>(token, RECEIPT_AUDIENCE)).toMatchObject({ aid: "11111111-2222-3333-4444-555555555555" });
    expect(await verify(token, "ais:session")).toBeNull();
  });
});

describe("OPEN_ACCESS testing switch", () => {
  it("turns on for 1/true/yes/on (any case, quoted or padded), and then everyone is staff", async () => {
    for (const value of ["1", "true", "TRUE", " yes ", '"1"', "on"]) {
      vi.stubEnv("OPEN_ACCESS", value);
      try {
        expect(await getSession(), value).toMatchObject({ role: "staff" });
      } finally {
        vi.unstubAllEnvs();
      }
    }
  });

  it("stays off for anything else", async () => {
    for (const value of ["0", "false", "", "no"]) {
      vi.stubEnv("OPEN_ACCESS", value);
      try {
        // Falls through to reading the session cookie, which fails outside a request.
        await expect(getSession(), value).rejects.toThrow();
      } finally {
        vi.unstubAllEnvs();
      }
    }
  });
});

describe("applicant ↔ Lead Alchemist contact link", () => {
  it("saves one Lead Alchemist contact per email and shows it on the applicants list", async () => {
    const email = `ghl-${Date.now()}@example.com`;
    await createApplication(form, answers({ email }), {});
    await createApplication(form, answers({ email: email.toUpperCase() }), {});
    expect(await unlinkedApplicantEmails(500)).toContain(email);

    await linkApplicantGhl(email.toUpperCase(), "contact123");
    expect((await getApplicant(email))?.ghlContactId).toBe("contact123");
    const [row] = await listApplicants({ q: email });
    expect(row).toMatchObject({ email, applications: 2, ghlContactId: "contact123" });
    expect(await unlinkedApplicantEmails(500)).not.toContain(email);

    await linkApplicantGhl(email, null);
    expect((await getApplicant(email))?.ghlContactId).toBeNull();
  });
});
