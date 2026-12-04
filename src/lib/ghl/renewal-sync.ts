import "server-only";
import type { SalesforceApi } from "@/lib/salesforce/api";
import { getContact, listCustomFields, updateContact } from "./client";
import { matchRenewalFields, planRenewalUpdate, readAccountRenewal, type RenewalFieldMatch, type RenewalPlan } from "./renewal-fields";

let laCache: { at: number; fields: Awaited<ReturnType<typeof listCustomFields>> } | null = null;
async function contactFields() {
  if (laCache && !process.env.VITEST && Date.now() - laCache.at < 300_000) return laCache.fields;
  const fields = await listCustomFields("contact");
  laCache = { at: Date.now(), fields };
  return fields;
}

/** Which Salesforce and Lead Alchemist fields the renewal fields use (for Settings and the dry run). */
export async function renewalFieldMap(sf: SalesforceApi): Promise<RenewalFieldMatch[]> {
  const [account, la] = await Promise.all([sf.describe("Account"), contactFields()]);
  return matchRenewalFields(account.fields, la);
}

export interface ContactRenewalResult extends RenewalPlan {
  ghlContactId: string;
  /** False when the contact wasn't found in Lead Alchemist. */
  found: boolean;
}

export interface AccountRenewalResult {
  account: { id: string; name: string } | null;
  /** Salesforce's values, by Lead Alchemist field name. */
  salesforce: Record<string, string>;
  contacts: ContactRenewalResult[];
}

/**
 * Copy the Salesforce Account's renewal fields onto each of these Lead Alchemist contacts.
 * With dryRun nothing is written: the result says what would change.
 */
export async function pushRenewalFields(
  sf: SalesforceApi,
  sfAccountId: string,
  ghlContactIds: string[],
  opts: { dryRun?: boolean; matches?: RenewalFieldMatch[] } = {},
): Promise<AccountRenewalResult> {
  const matches = opts.matches ?? (await renewalFieldMap(sf));
  const row = await readAccountRenewal(sf, sfAccountId, matches);
  const out: AccountRenewalResult = { account: row ? { id: String(row.Id), name: String(row.Name ?? "") } : null, salesforce: {}, contacts: [] };
  if (!row) return out;
  for (const m of matches) if (m.sf) out.salesforce[m.spec.laName] = row[m.sf.name] == null ? "" : String(row[m.sf.name]);
  for (const id of [...new Set(ghlContactIds)]) {
    const contact = await getContact(id);
    if (!contact) {
      out.contacts.push({ ghlContactId: id, found: false, changes: [], skipped: ["Contact not found in Lead Alchemist"], unconfigured: [], customFields: [] });
      continue;
    }
    const plan = planRenewalUpdate(matches, row, contact.customFields);
    if (!opts.dryRun && plan.customFields.length) await updateContact(id, { customFields: plan.customFields });
    out.contacts.push({ ghlContactId: id, found: true, ...plan });
  }
  return out;
}
