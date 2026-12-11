import Link from "next/link";
import { and, asc, ilike, inArray, isNotNull } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { getDb, schema } from "@/lib/db";
import { ghlConfig } from "@/lib/ghl/client";
import { pushRenewalFields, renewalFieldMap, type AccountRenewalResult } from "@/lib/ghl/renewal-sync";
import { salesforceClient } from "@/lib/salesforce/client";

export const metadata = { title: "Renewal fields | AIS Connect" };
export const dynamic = "force-dynamic";

const MAX = 3;

/**
 * Settings → Tools → Renewal fields: which Salesforce Account fields fill the renewal fields on each
 * Lead Alchemist contact, and a dry run for a few accounts that shows before and after. The dry run
 * only reads Salesforce and Lead Alchemist; values are written by the normal Lead Alchemist syncs.
 */
export default async function RenewalFieldsPage({ searchParams }: PageProps<"/admin/settings/renewal-fields">) {
  await requireStaff("/admin/settings/renewal-fields");
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const ids = (Array.isArray(sp.ids) ? sp.ids : sp.ids ? [sp.ids] : []).filter((id) => /^[0-9a-f-]{36}$/i.test(id)).slice(0, MAX);

  const sf = await salesforceClient();
  let error: string | null = null;
  let map: Awaited<ReturnType<typeof renewalFieldMap>> | null = null;
  if (!sf) error = "Salesforce isn't connected yet (Settings → Integrations).";
  else if (!(await ghlConfig())) error = "Lead Alchemist isn't connected yet (Settings → Integrations).";
  else map = await renewalFieldMap(sf).catch((err) => ((error = err instanceof Error ? err.message : String(err)), null));

  const db = await getDb();
  const found = q
    ? await db
        .select({ id: schema.clients.id, name: schema.clients.name })
        .from(schema.clients)
        .where(and(ilike(schema.clients.name, `%${q.replace(/[%_]/g, "")}%`), isNotNull(schema.clients.sfAccountId)))
        .orderBy(asc(schema.clients.name))
        .limit(25)
    : [];

  const runs: { name: string; clientId: string; result?: AccountRenewalResult; error?: string; people: Map<string, string> }[] = [];
  if (sf && map && ids.length) {
    const accounts = await db.select().from(schema.clients).where(inArray(schema.clients.id, ids));
    for (const a of accounts) {
      const people = await db.select().from(schema.contacts).where(inArray(schema.contacts.clientId, [a.id]));
      const names = new Map(people.filter((p) => p.ghlContactId).map((p) => [p.ghlContactId!, [p.firstName, p.lastName].filter(Boolean).join(" ") || "(no name)"]));
      if (!a.sfAccountId) {
        runs.push({ name: a.name, clientId: a.id, error: "Not linked to a Salesforce Account.", people: names });
        continue;
      }
      try {
        const result = await pushRenewalFields(sf, a.sfAccountId, [...names.keys()], { dryRun: true, matches: map });
        runs.push({ name: a.name, clientId: a.id, result, people: names });
      } catch (err) {
        runs.push({ name: a.name, clientId: a.id, error: err instanceof Error ? err.message : String(err), people: names });
      }
    }
  }

  return (
    <div>
      <p className="mb-2 text-sm">
        <Link className="btn-link" href="/admin/settings#tools">← Settings</Link>
      </p>
      <h1 className="mb-1 text-2xl font-semibold">Renewal fields on Lead Alchemist contacts</h1>
      <p className="mb-4 max-w-3xl text-sm text-[var(--muted)]">
        Every Lead Alchemist sync copies the Salesforce Account&apos;s policy expiration date and renewal link onto each of its contacts, for the
        renewal-reminder agent. Dates are written as YYYY-MM-DD, which Lead Alchemist date fields and filters use. Salesforce wins when they differ, an
        empty Salesforce value never blanks Lead Alchemist, and nothing is written to Salesforce. A missing Lead Alchemist field is reported, never
        created.
      </p>
      {error && <p className="mb-4 rounded-lg bg-[var(--danger-bg)] p-3 text-sm text-[var(--danger)]" role="alert">{error}</p>}

      {map && (
        <div className="card mb-6 overflow-x-auto !p-0">
          <table className="data-table">
            <thead>
              <tr>
                <th>Lead Alchemist contact field</th>
                <th>Field key and type</th>
                <th>Filled from Salesforce Account field</th>
              </tr>
            </thead>
            <tbody>
              {map.map((m) => (
                <tr key={m.spec.laName}>
                  <td>{m.spec.laName}</td>
                  <td className="text-xs">
                    {m.la ? (
                      <>
                        <code>{m.la.fieldKey}</code> · {m.la.dataType}
                        {m.spec.laType === "DATE" && m.la.dataType !== "DATE" && (
                          <span className="badge badge-warning ml-1">Not a Date field: date filters won&apos;t work</span>
                        )}
                      </>
                    ) : (
                      <span className="badge badge-warning">Missing: create it as {m.spec.laType === "DATE" ? "a Date" : "a Single line text"} field</span>
                    )}
                  </td>
                  <td>
                    {m.sf ? (
                      <>
                        {m.sf.label} <span className="text-xs text-[var(--muted)]">({m.sf.name}, {m.sf.type})</span>
                      </>
                    ) : (
                      <span className="badge badge-warning">Not found in Salesforce (or AIS Connect can&apos;t see it)</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {map && (
        <section className="card mb-6 max-w-3xl space-y-3 text-sm">
          <h2 className="font-semibold">Dry run (changes nothing)</h2>
          <form method="get" role="search" className="flex gap-2">
            <input name="q" defaultValue={q} placeholder="Account name" className="input" aria-label="Account name" />
            <button className="btn-secondary">Find</button>
          </form>
          {q && (
            <form method="get" className="space-y-2">
              <input type="hidden" name="q" value={q} />
              {found.length ? (
                <ul className="space-y-1">
                  {found.map((a) => (
                    <li key={a.id}>
                      <label className="flex items-center gap-2">
                        <input type="checkbox" name="ids" value={a.id} defaultChecked={ids.includes(a.id)} /> {a.name}
                      </label>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[var(--muted)]">No Salesforce-linked accounts match.</p>
              )}
              {found.length > 0 && <button className="btn-primary">Dry run the ticked accounts (up to {MAX})</button>}
            </form>
          )}
        </section>
      )}

      {runs.map((r) => (
        <section key={r.clientId} className="card mb-4 text-sm">
          <h2 className="mb-2 font-semibold">
            <Link className="btn-link" href={`/admin/clients/${r.clientId}`}>{r.name}</Link>
          </h2>
          {r.error && <p className="text-[var(--danger)]">{r.error}</p>}
          {r.result && (
            <>
              <p className="mb-2 text-[var(--muted)]">
                Salesforce:{" "}
                {Object.entries(r.result.salesforce)
                  .map(([k, v]) => `${k} = ${v || "(empty)"}`)
                  .join(" · ")}
              </p>
              {!r.result.contacts.length && <p>No contacts on this account are linked to Lead Alchemist yet.</p>}
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Contact</th>
                    <th>Field</th>
                    <th>Now in Lead Alchemist</th>
                    <th>Would become</th>
                  </tr>
                </thead>
                <tbody>
                  {r.result.contacts.flatMap((c) => [
                    ...c.changes.map((ch) => (
                      <tr key={`${c.ghlContactId}-${ch.field}`}>
                        <td>{r.people.get(c.ghlContactId) ?? c.ghlContactId}</td>
                        <td>{ch.field}</td>
                        <td>{ch.from}</td>
                        <td className="font-medium">{ch.to}</td>
                      </tr>
                    )),
                    ...(c.changes.length
                      ? []
                      : [
                          <tr key={`${c.ghlContactId}-none`}>
                            <td>{r.people.get(c.ghlContactId) ?? c.ghlContactId}</td>
                            <td colSpan={3} className="text-[var(--muted)]">Nothing to change</td>
                          </tr>,
                        ]),
                    ...[...c.unconfigured, ...c.skipped].map((s) => (
                      <tr key={`${c.ghlContactId}-${s}`}>
                        <td>{r.people.get(c.ghlContactId) ?? c.ghlContactId}</td>
                        <td colSpan={3} className="text-xs text-[var(--warning,#b45309)]">Not filled in: {s}</td>
                      </tr>
                    )),
                  ])}
                </tbody>
              </table>
            </>
          )}
        </section>
      ))}
    </div>
  );
}
