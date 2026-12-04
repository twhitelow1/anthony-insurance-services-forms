import { describe, expect, it } from "vitest";
import { forms } from "@/forms";
import { categoriesFor, categoryOf, categorySlugs, FORM_CATEGORIES } from "./categories";

describe("application categories", () => {
  const all = Object.keys(forms);

  it("covers every form exactly once, so none is hidden from the filter", () => {
    const listed = categoriesFor(all).flatMap((c) => c.slugs);
    expect([...listed].sort()).toEqual([...all].sort());
    expect(new Set(listed).size).toBe(listed.length);
  });

  it("groups the aerial studio and instructor forms, and both sport event brands", () => {
    expect(categorySlugs("aerial", all)).toEqual(["aerial-yoga-studio-application", "aerial-dance-studio-application", "aerial-instructor-application"]);
    expect(categorySlugs("sport-event", all)).toEqual(["sport-event-application", "martial-arts-event-application"]);
    expect(categoryOf("larp-event-application", all)?.label).toBe("LARP");
    expect(categoryOf("fitness-facility-application", all)?.label).toBe("Fitness Studio");
    expect(categoryOf("gymnastics-application", all)?.label).toBe("Gymnastics");
  });

  it("puts a form missing from the list under Other, and ignores unknown keys", () => {
    expect(categoriesFor([...all, "brand-new-application"]).at(-1)).toEqual({ key: "other", label: "Other", slugs: ["brand-new-application"] });
    expect(categorySlugs("nope", all)).toBeUndefined();
    expect(FORM_CATEGORIES.every((c) => c.slugs.every((s) => all.includes(s)))).toBe(true);
  });
});
