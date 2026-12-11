"use client";

import { createContext, useContext } from "react";
import { splitLinks } from "@/lib/forms/links";

/** The brand the form is shown in (ais, dsi, masi), so resource links open the matching page. */
export const BrandContext = createContext<string | undefined>(undefined);

/** Text with "[label](url)" links, opened in a new tab so the application isn't lost. */
export function RichText({ text }: { text: string }) {
  const brand = useContext(BrandContext);
  return (
    <>
      {splitLinks(text, brand).map((p, i) =>
        "href" in p ? (
          <a key={i} className="btn-link" href={p.href} target="_blank" rel="noopener">
            {p.text}
          </a>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  );
}
