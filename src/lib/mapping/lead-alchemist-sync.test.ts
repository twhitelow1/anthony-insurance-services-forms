import { describe, expect, it, vi } from "vitest";
import { linksFor } from "@/lib/integrations/urls";
import { createAccount, ensureClient, ensureContact, getClient, getContactByEmail, listClientEvents } from "@/lib/clients/repo";
import { mockSalesforce } from "@/test/salesforce-mock";

// Lead Alchemist stand-in. `scope` false = the token lacks the Businesses scopes (401 on Companies).
const la = vi.hoisted(() => ({
  scope: true,
  businesses: [] as { id: string; name: string }[],
  contacts: new Map<string, { id: string; email?: string; phone?: string; firstName?: string; lastName?: string; businessId?: string | null; companyName?: string; customFields?: unknown; tags?: string[]; type?: string }>(),
  attached: [] as { ids: string[]; businessId: string }[],
  companyProps: new Map<string, Record<string, unknown>>(),
  contactFields: [] as { id: string; name: string; fieldKey: string; dataType: string }[],
  companyFields: [
    { name: "Program", fieldKey: "business.program", dataType: "SINGLE_OPTIONS", options: [{ key: "gymnastics", label: "Gymnastics" }] },
    { name: "Legal Entity", fieldKey: "business.legal_entity", dataType: "SINGLE_OPTIONS", options: [{ key: "llc", label: "LLC" }] },
    { name: "GL Aggregate Limit", fieldKey: "business.gl_aggregate_limit", dataType: "MONETORY" },
    { name: "Number of Participants", fieldKey: "business.number_of_participants", dataType: "NUMERICAL" },
    { name: "Effective Date", fieldKey: "business.effective_date", dataType: "DATE" },
    { name: "Account Owner Alias", fieldKey: "business.account_owner_alias", dataType: "TEXT" },
    { name: "Inland Marine Policy", fieldKey: "business.inland_marine_policy", dataType: "TEXT" },
    { name: "Company Name", fieldKey: "business.name", dataType: "TEXT", standard: true },
  ],
}));
vi.mock("@/lib/ghl/client", async (orig) => {
  const real = await orig<typeof import("@/lib/ghl/client")>();
  const denied = (path: string) => new real.GhlError(real.leadAlchemistErrorMessage("GET", path, 401), 401, null);
  return {
    ...real,
    ghlConfig: async () => ({ token: "t", locationId: "LOC1" }),
    listBusinesses: async () => {
      if (!la.scope) throw denied("/businesses/?locationId=LOC1");
      return [...la.businesses]; // a fresh list, as the API returns
    },
    createBusiness: async (input: { name: string }) => {
      if (!la.scope) throw denied("/businesses/");
      const b = { id: `biz${la.businesses.length + 1}`, name: input.name };
      la.businesses.push(b);
      return b;
    },
    findContactByEmail: async (email: string) => [...la.contacts.values()].find((c) => c.email === email) ?? null,
    findContactByPhone: async () => null,
    getContact: async (id: string) => la.contacts.get(id) ?? null,
    upsertContact: async (input: { email?: string; companyName?: string }) => {
      const c = { id: `con${la.contacts.size + 1}`, email: input.email, companyName: input.companyName };
      la.contacts.set(c.id, c);
      return { new: true, contact: { id: c.id } };
    },
    addContactsToBusiness: async (ids: string[], businessId: string) => {
      if (!la.scope) throw denied("/contacts/bulk/business");
      la.attached.push({ ids, businessId });
      for (const id of ids) la.contacts.get(id)!.businessId = businessId;
    },
    upsertGhlLinkFields: async () => ({ missing: [] }),
    updateContact: async (id: string, input: Record<string, unknown>) => {
      const c = la.contacts.get(id)!;
      const { customFields, ...rest } = input as { customFields?: { id: string; field_value: unknown }[] };
      Object.assign(c, rest);
      // Like Lead Alchemist: written custom fields are merged into the contact's, and read back as { id, value }.
      if (customFields) {
        const have = new Map(((c.customFields as { id: string; value: unknown }[] | undefined) ?? []).map((f) => [f.id, f.value]));
        for (const f of customFields) have.set(f.id, f.field_value);
        c.customFields = [...have].map(([fid, value]) => ({ id: fid, value }));
      }
      return {};
    },
    createContact: async (input: { email?: string; companyName?: string }) => {
      const c = { id: `new${la.contacts.size + 1}`, email: input.email, companyName: input.companyName };
      la.contacts.set(c.id, c);
      return { contact: { id: c.id } };
    },
    addTags: async (id: string, tags: string[]) => {
      const c = la.contacts.get(id)!;
      c.tags = [...new Set([...(c.tags ?? []), ...tags])];
      return {};
    },
    listCustomFields: async () => la.contactFields,
    listBusinessFields: async () => la.companyFields,
    getBusinessProperties: async (id: string) => ({ ...(la.companyProps.get(id) ?? {}) }),
    updateBusinessProperties: async (id: string, props: Record<string, unknown>) => {
      la.companyProps.set(id, { ...(la.companyProps.get(id) ?? {}), ...props });
      return {};
    },
    createCustomField: async (name: string) => ({ id: `f-${name}`, name, fieldKey: name }),
  };
});

const LINKS = linksFor({ salesforce: null, ghl: "https://app.leadalchemist.io", ghlLocationId: "LOC1", app: "https://forms.example.com" });
const uniq = () => Math.random().toString(36).slice(2, 8);
const ACTOR = "staff:amy@anthonyinsuranceservices.com";

describe("accounts → Lead Alchemist Companies and contacts", () => {
  it("creates the Company, creates missing contacts when asked, and puts them in it", async () => {
    la.scope = true;
    const { syncAccountsToLeadAlchemist } = await import("./database");
    const tag = uniq();
    const clientId = await ensureClient({ email: `own.${tag}@gmail.com`, contactName: `Own ${tag}`, businessName: `Flip Gym ${tag}` });

    const without = await syncAccountsToLeadAlchemist([clientId], ACTOR, { sf: null, links: LINKS });
    expect(without.notes.join(" ")).toMatch(/1 skipped \(1 not in Lead Alchemist and "Create missing contacts" was unticked\)/);
    expect(without).toMatchObject({ done: 0, contacts: expect.objectContaining({ notCreated: 1, linked: 0, created: 0 }) });
    expect((await getContactByEmail(`own.${tag}@gmail.com`))!.ghlContactId).toBeNull();

    const r = await syncAccountsToLeadAlchemist([clientId], ACTOR, { sf: null, links: LINKS }, { createMissing: true });
    expect(r.done).toBe(1);
    const company = (await getClient(clientId))!.ghlCompanyId!;
    expect(la.businesses.find((b) => b.id === company)?.name).toBe(`Flip Gym ${tag}`);
    const person = (await getContactByEmail(`own.${tag}@gmail.com`))!;
    expect(la.contacts.get(person.ghlContactId!)).toMatchObject({ businessId: company, companyName: `Flip Gym ${tag}` });
  });

  it("still links and creates contacts when the token can't use Companies, and says how to fix it", async () => {
    la.scope = false;
    const { syncAccountsToLeadAlchemist } = await import("./database");
    const tag = uniq();
    const clientId = await ensureClient({ email: `b.${tag}@gmail.com`, contactName: `Bo ${tag}`, businessName: `Blocked Gym ${tag}` });
    const r = await syncAccountsToLeadAlchemist([clientId], ACTOR, { sf: null, links: LINKS }, { createMissing: true });
    expect(r.notes[0]).toMatch(/Companies scopes/);
    expect((await getClient(clientId))!.ghlCompanyId).toBeNull();
    expect((await getContactByEmail(`b.${tag}@gmail.com`))!.ghlContactId).toBeTruthy();
  });

  it("explains a 401 on Companies in plain words", async () => {
    const { leadAlchemistErrorMessage } = await vi.importActual<typeof import("@/lib/ghl/client")>("@/lib/ghl/client");
    expect(leadAlchemistErrorMessage("GET", "/businesses/?locationId=X", 401)).toMatch(/Companies scopes.*businesses\.readonly and businesses\.write/);
    expect(leadAlchemistErrorMessage("GET", "/contacts/abc", 500)).toBe("Lead Alchemist GET /contacts/abc failed: 500");
  });
});

describe("finding Lead Alchemist matches for unlinked contacts", () => {
  it("saves exact matches as suggestions, filters by them, and links them on sync", async () => {
    la.scope = true;
    const { findLaMatches, laMatchProgress } = await import("./la-matches");
    const { listAccountMap, listContactMap, syncAccountsToLeadAlchemist } = await import("./database");
    const tag = uniq();
    const withMatch = await ensureClient({ email: `m.${tag}@gmail.com`, contactName: `Mo ${tag}`, businessName: `Match Gym ${tag}` });
    const noMatch = await ensureClient({ email: `n.${tag}@gmail.com`, contactName: `No ${tag}`, businessName: `Lonely Gym ${tag}` });
    la.contacts.set(`la-${tag}`, { id: `la-${tag}`, email: `m.${tag}@gmail.com` });

    // Run until everything unlinked has been checked (other tests' contacts included).
    for (let i = 0; i < 50 && !(await findLaMatches({ timeBudgetMs: 5_000 })).done; i++);
    const progress = await laMatchProgress();
    expect(progress.remaining).toBe(0);
    expect(progress.suggested).toBeGreaterThan(0);

    const person = (await getContactByEmail(`m.${tag}@gmail.com`))!;
    expect(person).toMatchObject({ ghlContactId: null, laMatchId: `la-${tag}`, laMatchHow: "email" });
    expect((await getContactByEmail(`n.${tag}@gmail.com`))!.laMatchId).toBeNull();

    expect((await listAccountMap({ q: tag, filter: "la_suggested" })).rows.map((r) => r.id)).toEqual([withMatch]);
    expect((await listAccountMap({ q: tag, filter: "la_suggested" })).rows[0].laSuggested).toBe(1);
    expect((await listContactMap({ q: tag, filter: "la_suggested" })).rows.map((r) => r.contact.id)).toEqual([person.id]);

    await syncAccountsToLeadAlchemist([withMatch, noMatch], ACTOR, { sf: null, links: LINKS });
    expect((await getContactByEmail(`m.${tag}@gmail.com`))!.ghlContactId).toBe(`la-${tag}`);
    expect((await listAccountMap({ q: tag, filter: "la_suggested" })).rows).toHaveLength(0);
  });
});

describe("filling in Lead Alchemist from the app", () => {
  it("gives a phone-only caller their name, email and company, and never overwrites without asking", async () => {
    la.scope = true;
    const { syncContactsToLeadAlchemist } = await import("./database");
    const { updateLeadAlchemistDetails } = await import("@/lib/contacts/external");
    const tag = uniq();
    const clientId = await ensureClient({ email: `call.${tag}@gmail.com`, contactName: `Cal Ler${tag}`, businessName: `Ring Gym ${tag}`, phone: "5557771234" });
    const person = (await getContactByEmail(`call.${tag}@gmail.com`))!;
    // In Lead Alchemist they only ever called: the contact is just a phone number, named after it.
    la.contacts.set(`caller-${tag}`, { id: `caller-${tag}`, phone: "+15557771234", firstName: "+1 555-777-1234" });
    const { linkLaContact } = await import("@/lib/ghl/match");
    await linkLaContact(person.id, `caller-${tag}`, ACTOR);

    await syncContactsToLeadAlchemist([person.id], ACTOR, { sf: null, links: LINKS });
    const la1 = la.contacts.get(`caller-${tag}`)!;
    expect(la1).toMatchObject({ firstName: "Cal", lastName: `Ler${tag}`, email: `call.${tag}@gmail.com`, companyName: `Ring Gym ${tag}` });
    expect(la1.phone).toBe("+15557771234"); // already there: left as is
    expect(JSON.stringify(la1.customFields)).toContain(`/admin/clients/${clientId}`); // link back to the app

    // A different value in Lead Alchemist stays unless staff choose to replace it.
    la1.companyName = "Old Name";
    expect((await updateLeadAlchemistDetails(person.id, ACTOR)).fields).toEqual([]);
    expect((await updateLeadAlchemistDetails(person.id, ACTOR, { replace: true })).fields).toEqual(["companyName"]);

    // The review page: shows each field side by side, and writes only what's ticked.
    const { laDetailDifferences } = await import("@/lib/contacts/external");
    la1.companyName = "Old Name";
    const { rows } = await laDetailDifferences(person.id);
    expect(rows.find((r) => r.field === "companyName")).toMatchObject({ status: "differs", la: "Old Name", ais: `Ring Gym ${tag}` });
    expect(rows.find((r) => r.field === "email")?.status).toBe("same");
    expect((await updateLeadAlchemistDetails(person.id, ACTOR, { pick: [] })).fields).toEqual([]);
    expect(la.contacts.get(`caller-${tag}`)!.companyName).toBe("Old Name");
    expect((await updateLeadAlchemistDetails(person.id, ACTOR, { pick: ["companyName", "email"] })).fields).toEqual(["companyName"]);
    expect(la.contacts.get(`caller-${tag}`)!.companyName).toBe(`Ring Gym ${tag}`);
  });
});

describe("adding a Company before its contacts", () => {
  it("creates just the Company, then adds one contact to it later", async () => {
    la.scope = true;
    const { syncAccountsToLeadAlchemist } = await import("./database");
    const tag = uniq();
    const clientId = await ensureClient({ email: `first.${tag}@gmail.com`, contactName: `First ${tag}`, businessName: `Later Gym ${tag}` });
    const { ensureContact } = await import("@/lib/clients/repo");
    const second = await ensureContact({ clientId, email: `second.${tag}@gmail.com`, name: `Second ${tag}` });

    await syncAccountsToLeadAlchemist([clientId], ACTOR, { sf: null, links: LINKS }, { companyOnly: true });
    const company = (await getClient(clientId))!.ghlCompanyId!;
    expect(la.businesses.find((b) => b.id === company)?.name).toBe(`Later Gym ${tag}`);
    expect((await getContactByEmail(`first.${tag}@gmail.com`))!.ghlContactId).toBeNull(); // no contacts touched

    await syncAccountsToLeadAlchemist([clientId], ACTOR, { sf: null, links: LINKS }, { createMissing: true, contactIds: [second.id] });
    const added = (await getContactByEmail(`second.${tag}@gmail.com`))!;
    expect(la.contacts.get(added.ghlContactId!)).toMatchObject({ businessId: company });
    expect((await getContactByEmail(`first.${tag}@gmail.com`))!.ghlContactId).toBeNull(); // only the one asked for
    // The Company is reused, not created again (the stand-in's list is shared with the sync, so count distinct IDs).
    expect(new Set(la.businesses.filter((b) => b.name === `Later Gym ${tag}`).map((b) => b.id)).size).toBe(1);
  });
});

describe("reviewing a suggested Lead Alchemist contact", () => {
  it("suggests without linking, and after 'not them' never links it and creates a new contact", async () => {
    la.scope = true;
    const { checkLaMatch, denyLaMatch } = await import("./la-matches");
    const { syncAccountsToLeadAlchemist } = await import("./database");
    const tag = uniq();
    const clientId = await ensureClient({ email: `same.${tag}@gmail.com`, contactName: `Sam ${tag}`, businessName: `Twin Studio ${tag}` });
    la.contacts.set(`other-${tag}`, { id: `other-${tag}`, email: `same.${tag}@gmail.com`, firstName: "Someone Else" });
    const person = (await getContactByEmail(`same.${tag}@gmail.com`))!;

    expect(await checkLaMatch(person.id)).toMatchObject({ id: `other-${tag}`, how: "email" });
    expect((await getContactByEmail(`same.${tag}@gmail.com`))!.ghlContactId).toBeNull(); // only suggested

    await denyLaMatch(person.id);
    await syncAccountsToLeadAlchemist([clientId], ACTOR, { sf: null, links: LINKS }, { createMissing: true, contactIds: [person.id] });
    const after = (await getContactByEmail(`same.${tag}@gmail.com`))!;
    expect(after.ghlContactId).toBeTruthy();
    expect(after.ghlContactId).not.toBe(`other-${tag}`);
    expect(after.laMatchDeniedId).toBe(`other-${tag}`);
    expect((await checkLaMatch(person.id)).id).toBeNull(); // never suggested again
  });

  it("two contacts on an account with no Company: one Company, both in it (Contacts page and the accounts filter)", async () => {
    const { ensureContact } = await import("@/lib/clients/repo");
    const { sendToLeadAlchemist } = await import("@/lib/contacts/directory");
    const { listAccountDirectory } = await import("@/lib/accounts/directory");
    const tag = uniq();
    la.scope = true;
    const clientId = await ensureClient({ email: `one.${tag}@gmail.com`, contactName: `One ${tag}`, businessName: `Two People Gym ${tag}` });
    const one = (await getContactByEmail(`one.${tag}@gmail.com`))!;
    const two = await ensureContact({ clientId, name: `Two ${tag}`, email: `two.${tag}@gmail.com` });

    // The Accounts view lists it as having contacts not in Lead Alchemist yet.
    const before = (await listAccountDirectory({ q: tag, laMissing: true })).rows;
    expect(before.map((r) => r.appId)).toEqual([clientId]);
    expect(before[0].counts.appNotInLa).toBe(2);

    const companiesBefore = la.businesses.length;
    const r = await sendToLeadAlchemist([`a:${one.id}`, `a:${two.id}`], ACTOR, { sf: null, links: LINKS }, true);
    expect(r.done).toBe(2);
    expect(la.businesses.slice(companiesBefore).map((b) => b.name)).toEqual([`Two People Gym ${tag}`]); // one Company for the account, not one per person
    const company = la.businesses.at(-1)!;
    expect(company.name).toBe(`Two People Gym ${tag}`);
    expect((await getClient(clientId))!.ghlCompanyId).toBe(company.id);
    const ids = [(await getContactByEmail(`one.${tag}@gmail.com`))!.ghlContactId, (await getContactByEmail(`two.${tag}@gmail.com`))!.ghlContactId];
    for (const id of ids) expect(la.contacts.get(id!)!.businessId).toBe(company.id);
    expect((await listAccountDirectory({ q: tag, laMissing: true })).rows).toEqual([]);
  });
});

describe("the sync report counts every contact", () => {
  it("links, creates and skips with a reason, needs attention when any is skipped, and writes Type, tier and tags", async () => {
    la.scope = true;
    const { syncAccountsToLeadAlchemist } = await import("./database");
    const { ensureContact } = await import("@/lib/clients/repo");
    const { listAccountDirectory } = await import("@/lib/accounts/directory");
    const { saveSyncReport } = await import("@/lib/bulk/report");
    const { getDb, schema } = await import("@/lib/db");
    const { eq } = await import("drizzle-orm");
    const tag = uniq();
    const clientId = await ensureClient({ email: `a.${tag}@gmail.com`, contactName: `Ann ${tag}`, businessName: `Count Studio ${tag}` });
    await (await getDb()).update(schema.clients).set({ sfAccountType: "Past Client" }).where(eq(schema.clients.id, clientId));
    await ensureContact({ clientId, name: `Bea ${tag}`, email: `b.${tag}@gmail.com` }); // new: created
    await ensureContact({ clientId, name: `Cy ${tag}` }); // no email or phone
    await ensureContact({ clientId, name: `Di ${tag}`, email: `d.${tag}@gmail.com` }); // already in another Company
    la.contacts.set(`ann-${tag}`, { id: `ann-${tag}`, email: `a.${tag}@gmail.com` }); // already in Lead Alchemist: linked
    la.contacts.set(`di-${tag}`, { id: `di-${tag}`, email: `d.${tag}@gmail.com`, businessId: "someone-elses-company" });

    const r = await syncAccountsToLeadAlchemist([clientId], ACTOR, { sf: null, links: LINKS }, { createMissing: true });
    expect(r.contacts).toMatchObject({ linked: 1, created: 1, noEmailOrPhone: 1, otherCompany: 1, failed: 0 });
    expect(r.done).toBe(0); // not every contact made it, so the account isn't "done"
    expect(r.notes).toContainEqual(
      `Count Studio ${tag}: 4 contacts: 1 linked, 1 created, 2 skipped (1 no email or phone; 1 already in another Company (left there)).`,
    );
    expect(la.contacts.get(`di-${tag}`)!.businessId).toBe("someone-elses-company"); // never moved

    // Account Type (full text), client tier and the AIS Connect tags on each contact.
    const ann = la.contacts.get(`ann-${tag}`)!;
    expect(ann.customFields).toEqual(expect.arrayContaining([{ id: "f-Account Type", value: "Past Client" }, { id: "f-Client Tier", value: "Primary" }]));
    expect(ann.tags).toEqual(expect.arrayContaining(["ais-connect", "ais-business"]));
    expect(ann.type).toBe("Past Client"); // the built-in Contact Type, which lists the Salesforce Types
    expect(r.notes).toContainEqual(`Count Studio ${tag}: Ann ${tag}: Contact Type set in Lead Alchemist: Past Client`);
    const bea = la.contacts.get((await getContactByEmail(`b.${tag}@gmail.com`))!.ghlContactId!)!;
    expect(bea.customFields).toEqual(expect.arrayContaining([{ id: "f-Client Tier", value: "Secondary" }]));

    // "Contacts in Lead Alchemist" counts the two now in the Company straight away.
    const [row] = (await listAccountDirectory({ q: `Count Studio ${tag}` })).rows;
    expect(row.counts.laContacts).toBe(2);

    const report = await saveSyncReport({ title: "Synced to Lead Alchemist", scope: "test", actor: ACTOR, total: 1, done: r.done, notes: r.notes, contacts: r.contacts });
    expect(report.clean).toBe(false);
    expect(report.text).toMatch(/^Needs attention: .*Contacts: 1 linked, 1 created, 2 skipped/);
  });

  it("an empty Account Type never blanks the one in Lead Alchemist", async () => {
    la.scope = true;
    const { syncAccountsToLeadAlchemist } = await import("./database");
    const tag = uniq();
    const clientId = await ensureClient({ email: `e.${tag}@gmail.com`, contactName: `Eve ${tag}`, businessName: `No Type Gym ${tag}` });
    la.contacts.set(`eve-${tag}`, { id: `eve-${tag}`, email: `e.${tag}@gmail.com` });
    await syncAccountsToLeadAlchemist([clientId], ACTOR, { sf: null, links: LINKS });
    expect(JSON.stringify(la.contacts.get(`eve-${tag}`)!.customFields)).not.toContain("f-Account Type");
    expect(la.contacts.get(`eve-${tag}`)!.type).toBeUndefined();
  });
});

describe("Salesforce Account details → Lead Alchemist Company fields", () => {
  it("fills the Company's matching custom fields from Salesforce, changes only what differs, and never blanks", async () => {
    la.scope = true;
    const { syncAccountsToLeadAlchemist } = await import("./database");
    const tag = uniq();
    const sf = mockSalesforce();
    const { id: sfId } = await sf.api.create("Account", {
      Name: `Field Gym ${tag}`,
      Program__c: "Gymnastics",
      Legal_Entity__c: "LLC",
      GL_Aggregate_Limit__c: 2000000,
      Number_of_Participants__c: 120,
      Effective_Date__c: "2026-03-01",
      Owner: { Alias: "abaker" },
    });
    const account = await createAccount({ name: `Field Gym ${tag}`, sfAccountId: sfId });
    await ensureContact({ clientId: account.id, name: `Fi ${tag}`, email: `f.${tag}@gmail.com` });

    const r = await syncAccountsToLeadAlchemist([account.id], ACTOR, { sf: sf.api, links: LINKS }, { createMissing: true });
    const company = (await getClient(account.id))!.ghlCompanyId!;
    expect(la.companyProps.get(company)).toEqual({
      program: "gymnastics",
      legal_entity: "llc",
      gl_aggregate_limit: { currency: "default", value: 2000000 },
      number_of_participants: 120,
      effective_date: "2026-03-01",
      account_owner_alias: "abaker",
    });
    expect(r.notes.join(" ")).toMatch(/Company details updated from Salesforce: Program \(empty\) → gymnastics/);
    expect((await listClientEvents(account.id)).some((e) => e.type === "la_company_updated")).toBe(true);

    // Salesforce changes one value and empties another: only the change is written; nothing is blanked.
    const rec = sf.records.Account.find((a) => a.Id === sfId)!;
    rec.Number_of_Participants__c = 150;
    rec.Program__c = null;
    rec.Legal_Entity__c = "Partnership"; // not an option in Lead Alchemist
    const again = await syncAccountsToLeadAlchemist([account.id], ACTOR, { sf: sf.api, links: LINKS });
    expect(la.companyProps.get(company)).toMatchObject({ program: "gymnastics", legal_entity: "llc", number_of_participants: 150 });
    expect(again.notes.join(" ")).toMatch(/Number of Participants 120 → 150/);
    expect(again.notes.join(" ")).toMatch(/Legal Entity: "Partnership" isn't one of its options/);
  });
});

describe("Salesforce Account renewal details → Lead Alchemist contacts", () => {
  it("writes the expiration date (YYYY-MM-DD) and the renewal link onto every linked contact, once", async () => {
    la.scope = true;
    la.contactFields = [
      { id: "cf-ldc", name: "Last Date of Coverage", fieldKey: "contact.last_date_of_coverage", dataType: "DATE" },
      { id: "cf-fld", name: "FLD Renewal Link", fieldKey: "contact.fld_renewal_link", dataType: "TEXT" },
      { id: "cf-as", name: "American Specialty Renewal Link", fieldKey: "contact.american_specialty_renewal_link", dataType: "TEXT" },
    ];
    const { syncAccountsToLeadAlchemist } = await import("./database");
    const tag = uniq();
    const sf = mockSalesforce();
    sf.describes.Account.fields.push(
      { name: "Policy_Expiration_Date__c", type: "date", label: "Policy Expiration Date" },
      { name: "FLD_Renewal_Link__c", type: "url", label: "FLD Renewal Link" },
      { name: "American_Specialty_Renewal_Link__c", type: "url", label: "American Specialty Renewal Link" },
    );
    const { id: sfId } = await sf.api.create("Account", { Name: `Renew Gym ${tag}`, Policy_Expiration_Date__c: "2027-02-28", FLD_Renewal_Link__c: `https://fld.example/renew/${tag}` });
    const account = await createAccount({ name: `Renew Gym ${tag}`, sfAccountId: sfId });
    await ensureContact({ clientId: account.id, name: `Ren ${tag}`, email: `r.${tag}@gmail.com` });

    const r = await syncAccountsToLeadAlchemist([account.id], ACTOR, { sf: sf.api, links: LINKS }, { createMissing: true });
    const person = await getContactByEmail(`r.${tag}@gmail.com`);
    const contact = la.contacts.get(person!.ghlContactId!)!;
    expect(contact.customFields).toEqual(
      expect.arrayContaining([
        { id: "cf-ldc", value: "2027-02-28" },
        { id: "cf-fld", value: `https://fld.example/renew/${tag}` },
      ]),
    );
    expect(JSON.stringify(contact.customFields)).not.toContain("cf-as");
    expect(r.notes.join(" ")).toMatch(/renewal details updated on 1 Lead Alchemist contact\(s\): Last Date of Coverage \(empty\) → 2027-02-28/);
    expect((await listClientEvents(account.id)).some((e) => e.type === "la_contact_renewal_updated")).toBe(true);

    // Already in step: the next sync writes nothing.
    const again = await syncAccountsToLeadAlchemist([account.id], ACTOR, { sf: sf.api, links: LINKS });
    expect(again.notes.join(" ")).not.toMatch(/renewal details updated/);
    la.contactFields = [];
  });
});
