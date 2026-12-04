import type { FieldDescribe, SalesforceApi } from "@/lib/salesforce/api";
import { soqlString } from "@/lib/salesforce/api";
import type { GhlCustomField } from "./client";

/**
 * Salesforce Account → Lead Alchemist contact renewal fields, for the renewal-reminder voice agent:
 * the policy expiration date and the carrier renewal link (FLD or American Specialty; a client
 * usually has only one). Every contact of the Account gets the same values.
 *
 * Salesforce fields are found by API name or label, and Lead Alchemist contact fields by name, so
 * nothing here guesses a field key. A Lead Alchemist field that doesn't exist is reported, never
 * created. Salesforce is the source: a different value is replaced, and an empty Salesforce value
 * never blanks Lead Alchemist. Nothing is ever written to Salesforce.
 */

export interface RenewalFieldSpec {
  /** The Lead Alchemist contact custom field (matched by name). */
  laName: string;
  /** Salesforce Account fields that can fill it, by API name or label, first match wins. */
  sf: string[];
  /** The Lead Alchemist type it should be, for the "create this field" message. */
  laType: "DATE" | "TEXT";
}

export const RENEWAL_FIELDS: RenewalFieldSpec[] = [
  { laName: "Last Date of Coverage", sf: ["Policy_Expiration_Date__c", "Policy Expiration Date"], laType: "DATE" },
  { laName: "FLD Renewal Link", sf: ["FLD_Renewal_Link__c", "FLD Renewal Link"], laType: "TEXT" },
  { laName: "American Specialty Renewal Link", sf: ["American_Specialty_Renewal_Link__c", "American Specialty Renewal Link"], laType: "TEXT" },
];

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/__c$/, "")
    .replace(/[^a-z0-9]/g, "");

export interface RenewalFieldMatch {
  spec: RenewalFieldSpec;
  /** The Salesforce Account field read, or null when Salesforce has none of the names. */
  sf: { name: string; label: string; type: string } | null;
  /** The Lead Alchemist contact field written, or null when it doesn't exist yet. */
  la: GhlCustomField | null;
}

/** Find each renewal field's Salesforce Account field and Lead Alchemist contact field. */
export function matchRenewalFields(sfFields: FieldDescribe[], laFields: GhlCustomField[]): RenewalFieldMatch[] {
  return RENEWAL_FIELDS.map((spec) => {
    const wants = spec.sf.map(norm);
    const sf =
      wants.map((w) => sfFields.find((f) => norm(f.name) === w)).find(Boolean) ??
      wants.map((w) => sfFields.find((f) => norm(f.label ?? "") === w)).find(Boolean) ??
      null;
    const want = norm(spec.laName);
    const la = laFields.find((f) => norm(f.name) === want) ?? null;
    return { spec, sf: sf ? { name: sf.name, label: sf.label ?? sf.name, type: sf.type } : null, la };
  });
}

/** Salesforce's date as YYYY-MM-DD (Lead Alchemist date fields and filters take that), or null. */
export function toIsoDate(v: unknown): string | null {
  if (v === null || v === undefined || v === "") return null;
  const s = String(v).trim();
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const us = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (us) return `${us[3]}-${us[1].padStart(2, "0")}-${us[2].padStart(2, "0")}`;
  return null;
}

/** The value to write for one field, or why it can't be written. Null when Salesforce is empty. */
export function renewalValue(m: RenewalFieldMatch, raw: unknown): { value: string } | { skip: string } | null {
  if (raw === null || raw === undefined || String(raw).trim() === "") return null;
  if (m.spec.laType === "DATE") {
    const d = toIsoDate(raw);
    return d ? { value: d } : { skip: `"${String(raw)}" isn't a date` };
  }
  const text = String(raw).trim();
  return /^https?:\/\//i.test(text) ? { value: text } : { skip: `"${text}" isn't a link` };
}

const flat = (v: unknown): string => (v === null || v === undefined ? "" : Array.isArray(v) ? v.map(flat).join(";") : String(v).trim());
const same = (a: unknown, b: string) => {
  const x = flat(a);
  return x === b || (/^\d{4}-\d{2}-\d{2}/.test(x) && x.slice(0, 10) === b) || (/^\d+$/.test(x) && new Date(Number(x)).toISOString().slice(0, 10) === b);
};

export interface RenewalChange {
  field: string;
  from: string;
  to: string;
}

export interface RenewalPlan {
  /** What would change on the contact (field name, before, after). */
  changes: RenewalChange[];
  /** Values left as they are, with why (e.g. not a date). */
  skipped: string[];
  /** Fields that can't be filled until they're set up (no Salesforce field, no Lead Alchemist field). */
  unconfigured: string[];
  /** The custom-field payload for the Lead Alchemist contact update (empty when nothing changes). */
  customFields: { id: string; field_value: string }[];
}

/** Compare Salesforce's values with the contact's current ones. Pure: nothing is read or written. */
export function planRenewalUpdate(
  matches: RenewalFieldMatch[],
  sfRow: Record<string, unknown>,
  current: { id: string; value?: unknown }[] | undefined,
): RenewalPlan {
  const plan: RenewalPlan = { changes: [], skipped: [], unconfigured: [], customFields: [] };
  for (const m of matches) {
    if (!m.sf) {
      plan.unconfigured.push(`${m.spec.laName}: no matching Salesforce Account field (looked for ${m.spec.sf.join(" / ")})`);
      continue;
    }
    if (!m.la) {
      plan.unconfigured.push(`${m.spec.laName}: no Lead Alchemist contact field with that name (create it as ${m.spec.laType === "DATE" ? "a Date" : "a Single line text"} field)`);
      continue;
    }
    const next = renewalValue(m, sfRow[m.sf.name]);
    if (!next) continue;
    if ("skip" in next) {
      plan.skipped.push(`${m.spec.laName}: ${next.skip}`);
      continue;
    }
    const have = current?.find((c) => c.id === m.la!.id)?.value;
    if (same(have, next.value)) continue;
    plan.changes.push({ field: m.spec.laName, from: flat(have) || "(empty)", to: next.value });
    plan.customFields.push({ id: m.la.id, field_value: next.value });
  }
  return plan;
}

/** Read the renewal fields of one Salesforce Account. */
export async function readAccountRenewal(sf: SalesforceApi, sfAccountId: string, matches: RenewalFieldMatch[]) {
  const names = [...new Set(matches.flatMap((m) => (m.sf ? [m.sf.name] : [])))];
  if (!names.length) return null;
  const [row] = await sf.query<Record<string, unknown>>(`SELECT Id, Name, ${names.join(", ")} FROM Account WHERE Id = ${soqlString(sfAccountId)} LIMIT 1`);
  return row ?? null;
}
