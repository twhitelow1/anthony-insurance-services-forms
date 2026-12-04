/**
 * Application categories for staff filters: each groups one or more forms (by slug). A form not
 * listed here falls under "Other", so a new form is never hidden from the filter.
 */
export interface FormCategory {
  key: string;
  label: string;
  slugs: string[];
}

export const FORM_CATEGORIES: FormCategory[] = [
  { key: "larp", label: "LARP", slugs: ["larp-event-application"] },
  { key: "fitness", label: "Fitness Studio", slugs: ["fitness-facility-application"] },
  { key: "aerial", label: "Aerial (studio and instructor)", slugs: ["aerial-yoga-studio-application", "aerial-dance-studio-application", "aerial-instructor-application"] },
  { key: "gymnastics", label: "Gymnastics", slugs: ["gymnastics-application"] },
  { key: "sport-event", label: "Sport Event (AIS and martial arts)", slugs: ["sport-event-application", "martial-arts-event-application"] },
  { key: "martial-arts", label: "Martial Arts Instructor", slugs: ["martial-arts-instructor-application"] },
  { key: "special-event", label: "Special Event", slugs: ["special-event-application"] },
  { key: "camp", label: "Camp / Clinic", slugs: ["camp-clinic-application"] },
  { key: "facility", label: "Sports Facility and Boxing Gym", slugs: ["sports-facility-application", "boxing-gym-application"] },
  { key: "vendor", label: "Group Vendor Liability", slugs: ["group-vendor-liability-application"] },
  { key: "equipment", label: "Equipment (retired forms)", slugs: ["equipment-floater-application", "leisure-sport-equipment-application"] },
];

export const OTHER_CATEGORY = "other";

/** Categories with the forms that exist; "Other" collects any form not in a category. */
export function categoriesFor(allSlugs: string[]): FormCategory[] {
  const known = new Set(FORM_CATEGORIES.flatMap((c) => c.slugs));
  const other = allSlugs.filter((s) => !known.has(s));
  const out = FORM_CATEGORIES.map((c) => ({ ...c, slugs: c.slugs.filter((s) => allSlugs.includes(s)) })).filter((c) => c.slugs.length);
  return other.length ? [...out, { key: OTHER_CATEGORY, label: "Other", slugs: other }] : out;
}

/** The slugs of a category key, or undefined for an unknown key. */
export function categorySlugs(key: string | undefined, allSlugs: string[]): string[] | undefined {
  if (!key) return undefined;
  return categoriesFor(allSlugs).find((c) => c.key === key)?.slugs;
}

/** The category a form belongs to. */
export function categoryOf(slug: string, allSlugs: string[]): FormCategory | undefined {
  return categoriesFor(allSlugs).find((c) => c.slugs.includes(slug));
}
