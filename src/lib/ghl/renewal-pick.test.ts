import { describe, expect, it } from "vitest";
import type { FieldDescribe } from "@/lib/salesforce/api";
import { pickRenewal, renewalLinkFields } from "./renewal-pick";

const f = (name: string, label: string) => ({ name, label }) as FieldDescribe;
const fields = [
  f("Name", "Account Name"),
  f("AmerSpec_Renewal_Link__c", "AmerSpec Renewal Link"),
  f("Applications_Link__c", "Applications Link"),
  f("FLD_Renewal_Link__c", "FLD Renewal Link"),
  f("Policy_Expiration_Date__c", "Policy Expiration Date"),
];

describe("renewal fields", () => {
  it("finds the carrier renewal-link fields, FLD first", () => {
    expect(renewalLinkFields(fields).map((x) => x.name)).toEqual(["FLD_Renewal_Link__c", "AmerSpec_Renewal_Link__c"]);
  });

  it("works when only AmerSpec is readable", () => {
    expect(renewalLinkFields(fields.filter((x) => !x.name.startsWith("FLD"))).map((x) => x.name)).toEqual(["AmerSpec_Renewal_Link__c"]);
  });

  it("uses whichever link is filled and trims the date", () => {
    const links = renewalLinkFields(fields);
    expect(pickRenewal({ Policy_Expiration_Date__c: "2027-01-15", AmerSpec_Renewal_Link__c: "https://amerspec.example/r/1" }, links)).toEqual({
      expiration: "2027-01-15",
      link: "https://amerspec.example/r/1",
      note: undefined,
    });
  });

  it("prefers FLD and says so when both are filled", () => {
    const r = pickRenewal({ FLD_Renewal_Link__c: "https://fld.example/r", AmerSpec_Renewal_Link__c: "https://amerspec.example/r" }, renewalLinkFields(fields));
    expect(r.link).toBe("https://fld.example/r");
    expect(r.note).toMatch(/More than one renewal link/);
  });

  it("ignores empty, non-link and bad-date values", () => {
    expect(pickRenewal({ Policy_Expiration_Date__c: "soon", FLD_Renewal_Link__c: "  ", AmerSpec_Renewal_Link__c: "call us" }, renewalLinkFields(fields))).toEqual({
      expiration: null,
      link: null,
      note: undefined,
    });
  });
});
