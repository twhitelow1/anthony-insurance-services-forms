import "server-only";
import type { FieldDescribe, SalesforceApi } from "@/lib/salesforce/api";
import { soqlString } from "@/lib/salesforce/api";
import { getContact, listCustomFields, updateContact, type GhlCustomField } from "./client";
import { findField } from "./sync";
import { pickRenewal, renewalLinkFields, RENEWAL_CONTACT_FIELDS, EXPIRATION_FIELD } from "./renewal-pick";

export { pickRenewal, renewalLinkFields, RENEWAL_CONTACT_FIELDS, EXPIRATION_FIELD };

/**
 * Renewal facts onto each Lead Alchemist contact of a Salesforce Account (decided 2026-10-24, built
 * 2026-12-04): the Account's Policy Expiration Date → contact "Last Date of Coverage", and its carrier
 * renewal link (FLD or AmerSpec, whichever is filled) → contact "Renewal Link". The renewal reminder
 * call agent and the renewal workflows read these two contact fields.
 *
 * Salesforce is the source: a value that differs is replaced and an empty Salesforce value never blanks
 * Lead Alchemist. The two contact fields must already exist (the account is at its custom-field limit,
 * so they are never created here); if one is missing the report says so. Nothing is written to Salesforce.
 */

export interface RenewalPushResult {
  changed: { contactId: string; field: string; from: string; to: string }[];
  notes: string[];
}

let fieldCache: { at: number; fields: GhlCustomField[] } | null = null;
async function contactFields() {
  if (fieldCache && !process.env.VITEST && Date.now() - fieldCache.at < 300_000) return fieldCache.fields;
  const fields = await listCustomFields("contact");
  fieldCache = { at: Date.now(), fields };
  return fields;
}

let describeCache: { at: number; fields: FieldDescribe[] } | null = null;
async function accountFields(sf: SalesforceApi) {
  if (describeCache && !process.env.VITEST && Date.now() - describeCache.at < 600_000) return describeCache.fields;
  const fields = (await sf.describe("Account")).fields;
  describeCache = { at: Date.now(), fields };
  return fields;
}

const text = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim());

/** Read the Account's renewal facts and write them onto the given Lead Alchemist contacts. */
export async function pushContactRenewalFields(sf: SalesforceApi, sfAccountId: string, laContactIds: string[], opts: { dryRun?: boolean } = {}): Promise<RenewalPushResult> {
  const out: RenewalPushResult = { changed: [], notes: [] };
  if (!laContactIds.length) return out;

  const sfFields = await accountFields(sf);
  const links = renewalLinkFields(sfFields);
  const hasExpiration = sfFields.some((f) => f.name === EXPIRATION_FIELD);
  if (!hasExpiration) out.notes.push(`Salesforce field ${EXPIRATION_FIELD} isn't readable by AIS Connect, so Last Date of Coverage can't be filled.`);
  const select = [...new Set(["Id", ...(hasExpiration ? [EXPIRATION_FIELD] : []), ...links.map((l) => l.name)])];
  const [row] = await sf.query<Record<string, unknown>>(`SELECT ${select.join(", ")} FROM Account WHERE Id = ${soqlString(sfAccountId)} LIMIT 1`);
  if (!row) return out;

  const pick = pickRenewal(row, links);
  if (pick.note) out.notes.push(pick.note);
  if (!pick.expiration && !pick.link) return out;

  const laFields = await contactFields();
  const dateField = findField(laFields, RENEWAL_CONTACT_FIELDS.lastDateOfCoverage);
  const linkField = findField(laFields, RENEWAL_CONTACT_FIELDS.renewalLink);
  if (pick.expiration && !dateField) out.notes.push(`Lead Alchemist contact field "${RENEWAL_CONTACT_FIELDS.lastDateOfCoverage}" is missing.`);
  if (pick.link && !linkField) out.notes.push(`Lead Alchemist contact field "${RENEWAL_CONTACT_FIELDS.renewalLink}" is missing.`);

  for (const contactId of laContactIds) {
    const current = await getContact(contactId);
    if (!current) {
      out.notes.push(`Lead Alchemist contact ${contactId} wasn't found.`);
      continue;
    }
    const have = (id: string) => text(current.customFields?.find((c) => c.id === id)?.value);
    const write: { id: string; field_value: string }[] = [];
    if (pick.expiration && dateField) {
      const was = have(dateField.id);
      if (was.slice(0, 10) !== pick.expiration) {
        write.push({ id: dateField.id, field_value: pick.expiration });
        out.changed.push({ contactId, field: dateField.name, from: was || "(empty)", to: pick.expiration });
      }
    }
    if (pick.link && linkField) {
      const was = have(linkField.id);
      if (was !== pick.link) {
        write.push({ id: linkField.id, field_value: pick.link });
        out.changed.push({ contactId, field: linkField.name, from: was || "(empty)", to: pick.link });
      }
    }
    if (write.length && !opts.dryRun) await updateContact(contactId, { customFields: write });
  }
  return out;
}
