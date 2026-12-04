import "server-only";
import { randomInt } from "node:crypto";
import { and, asc, count, desc, eq, ilike, inArray, isNull, max, or, sql, type SQL } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import type { Applicant, Application, EventType } from "@/lib/db/schema";
import type { AiReview } from "@/lib/ai/review";
import { searchText } from "@/lib/forms/flatten";
import type { FormDefinition, FormValues } from "@/lib/forms/types";
import type { ApplicationStatus } from "./status";

const { applications, applicationEvents } = schema;

// Crockford-style alphabet: no 0/O, 1/I/L confusion when read over the phone.
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const newReference = () => {
  const pick = () => Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
  return `AIS-${pick()}-${pick()}`;
};

export const normalizeEmail = (e: string) => e.trim().toLowerCase();

const str = (v: FormValues[string]) => (typeof v === "string" ? v.trim() : "");

/** Columns derived from the answers, kept in sync on create and edit. */
function derived(form: FormDefinition, values: FormValues, reference: string) {
  const { signature, ...answers } = values;
  const email = normalizeEmail(str(values.email));
  const name = [str(values.first_name), str(values.last_name)].filter(Boolean).join(" ");
  const businessName = str(values.legal_business_name) || null;
  return {
    applicantEmail: email,
    applicantName: name || email,
    businessName,
    state: str(values.mailing_state) || null,
    values: answers,
    signature: typeof signature === "string" ? signature : null,
    searchText: searchText(form, answers, [reference, email, name, businessName ?? "", str(values.dba)]),
  };
}

export async function createApplication(
  form: FormDefinition,
  values: FormValues,
  meta: { ip?: string; userAgent?: string; isTest?: boolean },
): Promise<Application> {
  const db = await getDb();

  for (let attempt = 0; ; attempt++) {
    const reference = newReference();
    try {
      const [app] = await db
        .insert(applications)
        .values({
          reference,
          formSlug: form.slug,
          ...derived(form, values, reference),
          submittedIp: meta.ip,
          submittedUserAgent: meta.userAgent,
          isTest: meta.isTest ?? false,
        })
        .returning();
      await addEvent(app.id, "submitted", "client:" + app.applicantEmail, { clientVisible: true, message: "Application submitted" });
      return app;
    } catch (err) {
      // Reference collision is astronomically unlikely; retry a couple of times then give up.
      if (attempt < 2 && String(err).includes("applications_reference_unique")) continue;
      throw err;
    }
  }
}

/**
 * An application brought in from an old Lead Alchemist form or survey submission: kept with its
 * original date, marked as imported, and created quietly (no emails, no syncs, no AI review).
 * Null if that submission was already imported.
 */
export async function createImportedApplication(
  form: FormDefinition,
  values: FormValues,
  meta: { laSubmissionId: string; submittedAt: Date | null; laContactId?: string | null; extraSearch?: string[]; /** PNG data URL of the signature drawn in Lead Alchemist. */ signature?: string | null },
): Promise<Application | null> {
  const db = await getDb();
  for (let attempt = 0; ; attempt++) {
    const reference = newReference();
    const at = meta.submittedAt ?? new Date();
    const d = derived(form, values, reference);
    try {
      const [app] = await db
        .insert(applications)
        .values({
          reference,
          formSlug: form.slug,
          ...d,
          searchText: [d.searchText, ...(meta.extraSearch ?? [])].join(" \n ").slice(0, 100_000),
          importedFrom: "lead_alchemist",
          laSubmissionId: meta.laSubmissionId,
          signature: meta.signature ?? null,
          ghlContactId: meta.laContactId ?? null,
          createdAt: at,
          updatedAt: at,
        })
        .onConflictDoNothing({ target: applications.laSubmissionId })
        .returning();
      return app ?? null;
    } catch (err) {
      if (attempt < 2 && String(err).includes("applications_reference_unique")) continue;
      throw err;
    }
  }
}

export async function addEvent(
  applicationId: string,
  type: EventType,
  actor: string,
  opts: { clientVisible?: boolean; message?: string; data?: Record<string, unknown> } = {},
) {
  const db = await getDb();
  await db.insert(applicationEvents).values({
    applicationId,
    type,
    actor,
    clientVisible: opts.clientVisible ?? false,
    message: opts.message,
    data: opts.data,
  });
}

export async function getApplication(id: string): Promise<Application | undefined> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return undefined;
  const db = await getDb();
  const [app] = await db.select().from(applications).where(eq(applications.id, id)).limit(1);
  return app;
}

export async function getEvents(applicationId: string, { clientOnly = false } = {}) {
  const db = await getDb();
  return db
    .select()
    .from(applicationEvents)
    .where(
      clientOnly
        ? and(eq(applicationEvents.applicationId, applicationId), eq(applicationEvents.clientVisible, true))
        : eq(applicationEvents.applicationId, applicationId),
    )
    .orderBy(desc(applicationEvents.createdAt), desc(applicationEvents.id));
}

/** Columns for list views — never loads the answers or the signature. */
const listColumns = {
  id: applications.id,
  reference: applications.reference,
  formSlug: applications.formSlug,
  status: applications.status,
  applicantName: applications.applicantName,
  applicantEmail: applications.applicantEmail,
  businessName: applications.businessName,
  state: applications.state,
  createdAt: applications.createdAt,
  updatedAt: applications.updatedAt,
  aiHighFlags: applications.aiHighFlags,
  isTest: applications.isTest,
  importedFrom: applications.importedFrom,
  clientId: applications.clientId,
};
export type ApplicationListItem = {
  [K in keyof typeof listColumns]: Application[K];
};

export async function listForEmail(email: string): Promise<ApplicationListItem[]> {
  const db = await getDb();
  return db
    .select(listColumns)
    .from(applications)
    .where(eq(applications.applicantEmail, normalizeEmail(email)))
    .orderBy(desc(applications.createdAt));
}

export async function hasApplications(email: string) {
  const db = await getDb();
  const rows = await db
    .select({ id: applications.id })
    .from(applications)
    .where(eq(applications.applicantEmail, normalizeEmail(email)))
    .limit(1);
  return rows.length > 0;
}

export interface SearchParams {
  q?: string;
  status?: ApplicationStatus;
  state?: string;
  /** One kind of application (form slug). */
  form?: string;
  /** Any of these kinds of application (a category's form slugs). */
  forms?: string[];
  /** "imported": only ones brought in from Lead Alchemist; "new": only ones made in AIS Connect. */
  origin?: "imported" | "new";
  limit?: number;
  offset?: number;
  /** "account": grouped by business (A–Z), newest first within each. */
  order?: "latest" | "account";
}

type Filters = Pick<SearchParams, "q" | "status" | "state" | "form" | "forms" | "origin">;

/**
 * Staff search: full-text over every answer (stemmed, so "trampoline" matches
 * "trampolines"), plus partial matches on reference, name, email, and business.
 */
function applicationFilters({ q, status, state, form, forms, origin }: Filters) {
  const where: SQL[] = [];
  const query = q?.trim();
  if (query) {
    const like = `%${query.replace(/[%_\\]/g, (c) => "\\" + c)}%`;
    where.push(
      or(
        sql`to_tsvector('english', ${applications.searchText}) @@ websearch_to_tsquery('english', ${query})`,
        ilike(applications.reference, like),
        ilike(applications.applicantName, like),
        ilike(applications.applicantEmail, like),
        ilike(applications.businessName, like),
      )!,
    );
  }
  if (status) where.push(eq(applications.status, status));
  if (state) where.push(eq(applications.state, state.toUpperCase()));
  if (form) where.push(eq(applications.formSlug, form));
  if (forms) where.push(forms.length ? inArray(applications.formSlug, forms) : sql`false`);
  if (origin === "imported") where.push(eq(applications.importedFrom, "lead_alchemist"));
  if (origin === "new") where.push(isNull(applications.importedFrom));

  return { where: where.length ? and(...where) : undefined, query };
}

/** How many applications match a search (for "Showing 1–50 of N"). */
export async function countApplications(params: Filters) {
  const db = await getDb();
  return db.$count(applications, applicationFilters(params).where);
}

export async function searchApplications({ q, status, state, form, forms, origin, limit = 50, offset = 0, order = "latest" }: SearchParams) {
  const db = await getDb();
  const { where, query } = applicationFilters({ q, status, state, form, forms, origin });
  const rank = sql<number>`ts_rank(to_tsvector('english', ${applications.searchText}), websearch_to_tsquery('english', ${query ?? ""}))`;

  const accountName = sql<string>`coalesce(${schema.clients.name}, ${applications.businessName}, ${applications.applicantName})`;
  return db
    .select({ ...listColumns, accountName, contactName: schema.contacts.name })
    .from(applications)
    .leftJoin(schema.clients, eq(schema.clients.id, applications.clientId))
    .leftJoin(schema.contacts, eq(schema.contacts.id, applications.contactId))
    .where(where)
    .orderBy(
      ...(order === "account"
        ? [asc(sql`lower(${accountName})`), asc(applications.clientId), desc(applications.createdAt)]
        : query
          ? [desc(rank), desc(applications.createdAt)]
          : [desc(applications.createdAt)]),
    )
    .limit(Math.min(limit, 200))
    .offset(offset);
}

export async function setStatus(
  id: string,
  status: ApplicationStatus,
  actor: string,
  note?: string,
): Promise<{ app: Application; previous: ApplicationStatus } | undefined> {
  const db = await getDb();
  const current = await getApplication(id);
  if (!current) return undefined;
  const [app] = await db
    .update(applications)
    .set({ status, updatedAt: new Date() })
    .where(eq(applications.id, id))
    .returning();
  await addEvent(id, "status_changed", actor, {
    clientVisible: true,
    message: note?.trim() || undefined,
    data: { from: current.status, to: status },
  });
  return { app, previous: current.status };
}

export async function addStaffNote(id: string, actor: string, message: string, clientVisible: boolean) {
  await addEvent(id, "staff_note", actor, { clientVisible, message: message.trim() });
}

export async function setGhlIds(id: string, ids: { contactId: string; opportunityId?: string }) {
  const db = await getDb();
  await db
    .update(applications)
    .set({ ghlContactId: ids.contactId, ...(ids.opportunityId ? { ghlOpportunityId: ids.opportunityId } : {}) })
    .where(eq(applications.id, id));
}

export async function saveAiReview(id: string, review: AiReview) {
  const db = await getDb();
  await db
    .update(applications)
    .set({ aiReview: review, aiHighFlags: review.flags.filter((f) => f.severity === "high").length })
    .where(eq(applications.id, id));
}

export async function getByReference(reference: string): Promise<Application | undefined> {
  const db = await getDb();
  const [app] = await db
    .select()
    .from(applications)
    .where(eq(applications.reference, reference.trim().toUpperCase()))
    .limit(1);
  return app;
}

/**
 * Staff edit of the answers. Returns the updated application and the labels of
 * the questions that changed (recorded on the activity log).
 */
export async function updateAnswers(
  form: FormDefinition,
  id: string,
  values: FormValues,
  actor: string,
): Promise<{ app: Application; changed: string[] } | undefined> {
  const current = await getApplication(id);
  if (!current) return undefined;
  const next = derived(form, values, current.reference);
  // Keep the applicant's signature unless staff replaced it.
  if (!next.signature) next.signature = current.signature;

  const before: FormValues = { ...current.values, signature: current.signature ?? undefined };
  const after: FormValues = { ...next.values, signature: next.signature ?? undefined };
  const labels = new Map(form.sections.flatMap((s) => s.fields).map((f) => [f.id, "label" in f && f.label ? f.label : f.id]));
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const changed = [...keys]
    .filter((k) => JSON.stringify(before[k] ?? "") !== JSON.stringify(after[k] ?? ""))
    .map((k) => labels.get(k) ?? labels.get(k.split("__")[0]) ?? k);
  const uniqueChanged = [...new Set(changed)];

  const db = await getDb();
  const [app] = await db
    .update(applications)
    .set({ ...next, updatedAt: new Date() })
    .where(eq(applications.id, id))
    .returning();
  await addEvent(id, "answers_edited", actor, {
    message: uniqueChanged.length ? `Edited: ${uniqueChanged.join(", ")}` : "Saved with no changes",
    data: { changed: uniqueChanged },
  });
  return { app, changed: uniqueChanged };
}

/** Permanently delete an application with its PDFs and activity log. */
export async function deleteApplication(id: string) {
  const db = await getDb();
  const [row] = await db
    .delete(applications)
    .where(eq(applications.id, id))
    .returning({ reference: applications.reference });
  return row;
}

export interface ApplicantSummary {
  email: string;
  name: string;
  businessName: string | null;
  applications: number;
  lastApplied: Date;
  ghlContactId: string | null;
}

/** Everyone who has applied, one row per email address, most recent first. */
export async function listApplicants({ q, limit = 100 }: { q?: string; limit?: number } = {}): Promise<ApplicantSummary[]> {
  const db = await getDb();
  const query = q?.trim();
  const like = query ? `%${query.replace(/[%_\\]/g, (c) => "\\" + c)}%` : undefined;
  const rows = await db
    .select({
      email: applications.applicantEmail,
      name: max(applications.applicantName),
      businessName: max(applications.businessName),
      applications: count(),
      lastApplied: max(applications.createdAt),
      ghlContactId: max(schema.applicants.ghlContactId),
    })
    .from(applications)
    .leftJoin(schema.applicants, eq(schema.applicants.email, applications.applicantEmail))
    .where(
      like
        ? or(ilike(applications.applicantEmail, like), ilike(applications.applicantName, like), ilike(applications.businessName, like))
        : undefined,
    )
    .groupBy(applications.applicantEmail)
    .orderBy(desc(max(applications.createdAt)))
    .limit(Math.min(limit, 500));
  return rows.map((r) => ({
    email: r.email,
    name: r.name ?? r.email,
    businessName: r.businessName,
    applications: Number(r.applications),
    lastApplied: r.lastApplied ?? new Date(0),
    ghlContactId: r.ghlContactId ?? null,
  }));
}

/** The applicant's saved Lead Alchemist link, if any. */
export async function getApplicant(email: string): Promise<Applicant | undefined> {
  const db = await getDb();
  const [row] = await db.select().from(schema.applicants).where(eq(schema.applicants.email, normalizeEmail(email))).limit(1);
  return row;
}

/** Save which Lead Alchemist contact belongs to this email (null unlinks). */
export async function linkApplicantGhl(email: string, contactId: string | null) {
  const db = await getDb();
  const now = new Date();
  const set = { ghlContactId: contactId, ghlLinkedAt: contactId ? now : null, updatedAt: now };
  await db
    .insert(schema.applicants)
    .values({ email: normalizeEmail(email), ...set })
    .onConflictDoUpdate({ target: schema.applicants.email, set });
  // The same person's Contact record (Admin → Accounts) carries the link too.
  const owner = db.select({ id: schema.contactEmails.contactId }).from(schema.contactEmails).where(eq(schema.contactEmails.email, normalizeEmail(email)));
  await db.update(schema.contacts).set({ ghlContactId: contactId, updatedAt: now }).where(inArray(schema.contacts.id, owner));
}

/** Applicant emails with no Lead Alchemist contact saved yet (for "Link all to Lead Alchemist"). */
export async function unlinkedApplicantEmails(limit = 50): Promise<string[]> {
  const db = await getDb();
  const rows = await db
    .selectDistinct({ email: applications.applicantEmail })
    .from(applications)
    .leftJoin(schema.applicants, eq(schema.applicants.email, applications.applicantEmail))
    .where(sql`${schema.applicants.ghlContactId} is null`)
    .limit(limit);
  return rows.map((r) => r.email);
}
