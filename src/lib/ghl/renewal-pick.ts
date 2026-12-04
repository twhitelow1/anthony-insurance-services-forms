import type { FieldDescribe } from "@/lib/salesforce/api";

/** The Lead Alchemist contact fields the renewal call agent and renewal workflows read. */
export const RENEWAL_CONTACT_FIELDS = {
  lastDateOfCoverage: "Last Date of Coverage",
  renewalLink: "Renewal Link",
} as const;

/** The Salesforce Account field holding the policy's last day of coverage. */
export const EXPIRATION_FIELD = "Policy_Expiration_Date__c";

const norm = (s: string) => s.toLowerCase().replace(/__c$/, "").replace(/[^a-z0-9]/g, "");

/**
 * The Account's carrier renewal-link fields ("FLD Renewal Link", "AmerSpec Renewal Link", …): any custom
 * field whose label or API name contains "renewal link". FLD first, then the rest in label order, so the
 * choice is stable when an Account somehow has more than one filled.
 */
export function renewalLinkFields(fields: FieldDescribe[]): FieldDescribe[] {
  const hits = fields.filter((f) => f.name.endsWith("__c") && (norm(f.label ?? "").includes("renewallink") || norm(f.name).includes("renewallink")));
  const rank = (f: FieldDescribe) => (/fld/i.test(`${f.label ?? ""} ${f.name}`) ? 0 : 1);
  return hits.sort((a, b) => rank(a) - rank(b) || (a.label ?? a.name).localeCompare(b.label ?? b.name));
}

const text = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim());

/** The expiration date (YYYY-MM-DD) and the one renewal link to use, from a Salesforce Account row. */
export function pickRenewal(row: Record<string, unknown>, links: FieldDescribe[]): { expiration: string | null; link: string | null; note?: string } {
  const rawDate = text(row[EXPIRATION_FIELD]);
  const expiration = /^\d{4}-\d{2}-\d{2}/.test(rawDate) ? rawDate.slice(0, 10) : null;
  const filled = links.map((f) => ({ f, v: text(row[f.name]) })).filter((x) => /^https?:\/\//i.test(x.v));
  const link = filled[0]?.v ?? null;
  const note =
    filled.length > 1
      ? `More than one renewal link is filled in Salesforce (${filled.map((x) => x.f.label ?? x.f.name).join(", ")}); used ${filled[0].f.label ?? filled[0].f.name}.`
      : undefined;
  return { expiration, link, note };
}
