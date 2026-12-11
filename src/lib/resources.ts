/**
 * Applicant resource pages (/resources/<kind>?brand=ais|masi|dsi): the sample waiver and the guide
 * to risk management linked from the applications. Their downloads are documents staff upload in
 * Admin → Documents and tick for a resource page, per brand ("resource:waiver:masi") or for every
 * brand ("resource:waiver").
 */
export const RESOURCES = {
  waiver: {
    title: "Sample Liability Waiver & Waiver Creation Guide",
    intro:
      "Every participant (or their parent or guardian) should sign a release and waiver of liability before taking part. Use the sample waiver and guide below as a starting point for your own, and have it reviewed by your attorney before you use it.",
  },
  "risk-management": {
    title: "Guide to Risk Management",
    intro:
      "A written risk management plan sets out your safety policies, procedures and emergency response plans, and helps prevent accidents and injuries. Use the guide below to develop yours.",
  },
} as const;

export type ResourceKind = keyof typeof RESOURCES;
export const isResourceKind = (k: string): k is ResourceKind => k in RESOURCES;

/** Brands with their own resource pages. */
export const RESOURCE_BRANDS = ["ais", "masi", "dsi"] as const;

/** Every target a document can be ticked for, with the label staff see. */
export const RESOURCE_TARGETS: { value: string; label: string }[] = (Object.keys(RESOURCES) as ResourceKind[]).flatMap((k) => [
  { value: `resource:${k}`, label: `${RESOURCES[k].title} page (every brand)` },
  ...RESOURCE_BRANDS.map((b) => ({ value: `resource:${k}:${b}`, label: `${RESOURCES[k].title} page (${b.toUpperCase()} only)` })),
]);
export const isResourceTarget = (v: string) => RESOURCE_TARGETS.some((t) => t.value === v);
