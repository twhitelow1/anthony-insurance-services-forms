import { describe, expect, it } from "vitest";
import { matchRenewalFields, planRenewalUpdate, toIsoDate } from "./renewal-fields";

const la = (name: string, id: string, dataType = "TEXT") => ({ id, name, dataType, fieldKey: `contact.${name.toLowerCase().replace(/\W+/g, "_")}` });
const SF = [
  { name: "Policy_Expiration_Date__c", type: "date", label: "Policy Expiration Date" },
  { name: "FLD_Renewal_Link__c", type: "url", label: "FLD Renewal Link" },
  { name: "Am_Spec_Link__c", type: "url", label: "American Specialty Renewal Link" },
  { name: "Name", type: "string", label: "Account Name" },
];
const LA = [la("Last Date of Coverage", "f1", "DATE"), la("FLD Renewal Link", "f2"), la("American Specialty Renewal Link", "f3")];

describe("renewal fields: Salesforce Account → Lead Alchemist contact", () => {
  it("matches Salesforce fields by API name or label and Lead Alchemist fields by name", () => {
    const m = matchRenewalFields(SF, LA);
    expect(m.map((x) => [x.spec.laName, x.sf?.name, x.la?.id])).toEqual([
      ["Last Date of Coverage", "Policy_Expiration_Date__c", "f1"],
      ["FLD Renewal Link", "FLD_Renewal_Link__c", "f2"],
      ["American Specialty Renewal Link", "Am_Spec_Link__c", "f3"],
    ]);
  });

  it("reports a missing Lead Alchemist field instead of guessing a key", () => {
    const m = matchRenewalFields(SF, [LA[0]]);
    const plan = planRenewalUpdate(m, { FLD_Renewal_Link__c: "https://example.com/r/1" }, []);
    expect(plan.customFields).toEqual([]);
    expect(plan.unconfigured.join(" ")).toMatch(/FLD Renewal Link: no Lead Alchemist contact field.*Single line text/);
  });

  it("writes the date as YYYY-MM-DD and whichever renewal link is filled in", () => {
    const m = matchRenewalFields(SF, LA);
    const plan = planRenewalUpdate(m, { Policy_Expiration_Date__c: "2027-03-15", FLD_Renewal_Link__c: "https://fld.example/renew/9", Am_Spec_Link__c: null }, []);
    expect(plan.customFields).toEqual([
      { id: "f1", field_value: "2027-03-15" },
      { id: "f2", field_value: "https://fld.example/renew/9" },
    ]);
    expect(plan.changes[0]).toEqual({ field: "Last Date of Coverage", from: "(empty)", to: "2027-03-15" });
  });

  it("leaves values that already match, and never blanks Lead Alchemist from an empty Salesforce value", () => {
    const m = matchRenewalFields(SF, LA);
    const current = [
      { id: "f1", value: "2027-03-15T00:00:00.000Z" },
      { id: "f3", value: "https://old.example/as" },
    ];
    const plan = planRenewalUpdate(m, { Policy_Expiration_Date__c: "2027-03-15", Am_Spec_Link__c: "" }, current);
    expect(plan.customFields).toEqual([]);
    expect(plan.changes).toEqual([]);
  });

  it("replaces a different value, treating a Lead Alchemist timestamp as its date", () => {
    const m = matchRenewalFields(SF, LA);
    const plan = planRenewalUpdate(m, { Policy_Expiration_Date__c: "2027-04-01" }, [{ id: "f1", value: Date.UTC(2027, 2, 15) }]);
    expect(plan.changes).toEqual([{ field: "Last Date of Coverage", from: String(Date.UTC(2027, 2, 15)), to: "2027-04-01" }]);
  });

  it("skips values that aren't a date or a link", () => {
    const m = matchRenewalFields(SF, LA);
    const plan = planRenewalUpdate(m, { Policy_Expiration_Date__c: "soon", FLD_Renewal_Link__c: "call us" }, []);
    expect(plan.customFields).toEqual([]);
    expect(plan.skipped).toHaveLength(2);
  });

  it("reads US-style dates too", () => {
    expect(toIsoDate("3/5/2027")).toBe("2027-03-05");
    expect(toIsoDate("2027-03-05")).toBe("2027-03-05");
    expect(toIsoDate("")).toBeNull();
  });
});
