/** The listing's own photos only: http(s) URLs from its image_urls, in order, without repeats. */
export function galleryUrls(urls: string[] | undefined): string[] {
  const out: string[] = [];
  for (const raw of urls ?? []) {
    if (typeof raw !== "string") continue;
    try {
      const url = new URL(raw);
      if ((url.protocol === "https:" || url.protocol === "http:") && !out.includes(url.href)) out.push(url.href);
    } catch {
      /* not a URL: skipped */
    }
  }
  return out;
}
