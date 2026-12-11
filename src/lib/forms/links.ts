/**
 * Inline links in form text: "[label](url)". Shown as a link that opens in a new tab, so the
 * applicant keeps their place in the application; in a PDF or email only the label shows.
 * Links to AIS Connect's own resource pages (/resources/…) carry the form's brand.
 */
export const LINK_RE = /\[([^\]]+)\]\(([^)\s]+)\)/g;

export type TextPart = { text: string } | { text: string; href: string };

export function splitLinks(s: string, brand?: string): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const m of s.matchAll(LINK_RE)) {
    if (m.index! > last) parts.push({ text: s.slice(last, m.index) });
    let href = m[2];
    if (brand && href.startsWith("/resources/")) href += `${href.includes("?") ? "&" : "?"}brand=${encodeURIComponent(brand)}`;
    parts.push({ text: m[1], href });
    last = m.index! + m[0].length;
  }
  if (last < s.length) parts.push({ text: s.slice(last) });
  return parts;
}

/** The text with links reduced to their labels (PDFs, emails, plain summaries). */
export const plainText = (s: string) => s.replace(LINK_RE, "$1");
