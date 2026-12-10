// The app's addresses (hash routes) for notes and lists, in one place.

export function noteHref(path: string, heading?: string): string {
  const q = new URLSearchParams({ p: path });
  if (heading) q.set("h", heading);
  return `#/note?${q}`;
}

/** The page for a link to a note not yet written: who links to it. */
export function missingHref(name: string): string {
  return `#/missing?${new URLSearchParams({ n: name })}`;
}

export function searchHref(query: string): string {
  return `#/search?${new URLSearchParams({ q: query })}`;
}

/** An element id for a heading, so [[Note#Heading]] can scroll to it. */
export function headingId(text: string): string {
  const slug = text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "");
  return `h-${slug}`;
}
