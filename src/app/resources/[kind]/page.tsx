import { notFound } from "next/navigation";
import { BRANDS, brandCss, isBrand } from "@/lib/brands";
import { raleway } from "@/lib/fonts/brand";
import { libraryForForm, libraryPath, type LibraryItem } from "@/lib/library";
import { isResourceKind, RESOURCES } from "@/lib/resources";

export const dynamic = "force-dynamic";

/** Applicant resource page (sample waiver, guide to risk management) in the brand of the application that linked it. */
export default async function ResourcePage({ params, searchParams }: PageProps<"/resources/[kind]">) {
  const { kind } = await params;
  if (!isResourceKind(kind)) notFound();
  const sp = await searchParams;
  const brand = BRANDS[isBrand(sp.brand) ? sp.brand : "ais"];
  const r = RESOURCES[kind];
  const load = (target: string) => libraryForForm(target).catch((): LibraryItem[] => []);
  const [own, shared] = await Promise.all([load(`resource:${kind}:${brand.id}`), load(`resource:${kind}`)]);
  const docs = [...own, ...shared.filter((d) => !own.some((o) => o.id === d.id))];

  return (
    <main className={`mx-auto w-full max-w-3xl px-4 py-10 sm:py-14 ${raleway.className}`}>
      <title>{`${r.title} | ${brand.name}`}</title>
      <meta name="robots" content="noindex" />
      <style>{brandCss(brand, false)}</style>
      <header className="mb-8">
        {brand.logo ? (
          // eslint-disable-next-line @next/next/no-img-element -- hot-linked from the brand's own site
          <img
            src={brand.logo}
            alt={brand.name}
            className={`mb-4 h-14 w-auto ${brand.logoBg ? "rounded-lg px-4 py-2" : ""}`}
            style={brand.logoBg ? { background: brand.logoBg, boxSizing: "content-box" } : undefined}
          />
        ) : (
          <p className="mb-3 text-sm font-semibold uppercase tracking-[0.18em] text-[var(--accent-strong)]">{brand.name}</p>
        )}
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{r.title}</h1>
        <p className="mt-3 text-lg text-[var(--muted)]">{r.intro}</p>
      </header>
      <section className="card space-y-3" aria-labelledby="downloads">
        <h2 id="downloads" className="text-xl font-semibold">Downloads</h2>
        {docs.length ? (
          <ul className="space-y-2">
            {docs.map((d) => (
              <li key={d.id}>
                <a className="btn-link font-medium" href={libraryPath(d)} target="_blank" rel="noopener">{d.title}</a>
                {d.description && <span className="text-[var(--muted)]"> — {d.description}</span>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[var(--muted)]">Our team can send you these documents: reply to your application confirmation email or contact us at {new URL(brand.site).host.replace(/^www\./, "")}.</p>
        )}
      </section>
      <p className="mt-6 text-sm text-[var(--muted)]">You can close this tab to go back to your application. Your progress is saved.</p>
    </main>
  );
}
