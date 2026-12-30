import type { Picture } from "../db";

interface CommonsPage {
  index: number;
  imageinfo?: {
    thumburl: string;
    descriptionurl: string;
    extmetadata?: Partial<Record<"Artist" | "LicenseShortName", { value: string }>>;
  }[];
}

export class ImageError extends Error {
  /** retryMs: how long to wait before asking again. */
  constructor(message: string, readonly retryMs = 60_000) {
    super(message);
  }
}

const BUSY = "Picture search is busy. Try again in a minute.";
const QUICK_TRIES = 3;

/**
 * Search Wikimedia Commons, which is free and needs no key. Its search often
 * reports "too busy" for a moment, so try a few times before giving up.
 */
export async function searchPictures(query: string, count = 1, pauseMs = 4000): Promise<Picture[]> {
  for (let attempt = 1; ; attempt++) {
    const found = await searchOnce(query, count);
    if (found) return found;
    if (attempt === QUICK_TRIES) throw new ImageError(BUSY);
    await new Promise((r) => setTimeout(r, pauseMs));
  }
}

/** Null means the service was too busy to answer. */
async function searchOnce(query: string, count: number): Promise<Picture[] | null> {
  const params = new URLSearchParams({
    action: "query",
    format: "json",
    formatversion: "2",
    origin: "*",
    generator: "search",
    gsrsearch: `${query} filemime:image/jpeg`, // JPEGs are photos; PNGs are mostly diagrams.
    gsrnamespace: "6",
    gsrlimit: String(count),
    prop: "imageinfo",
    iiprop: "url|extmetadata",
    iiurlwidth: "500",
    iiextmetadatafilter: "Artist|LicenseShortName",
  });
  let res: Response;
  try {
    res = await fetch(`https://commons.wikimedia.org/w/api.php?${params}`, { signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new ImageError("No connection to Wikimedia.");
  }
  if (!res.ok) {
    const wait = Number(res.headers.get("retry-after")) * 1000 || 0;
    throw new ImageError(BUSY, Math.max(wait, 60_000));
  }
  const body = (await res.json()) as { error?: unknown; query?: { pages: CommonsPage[] } };
  // "Too busy" arrives as a normal 200 reply, and must not look like "no pictures".
  if (body.error) return null;
  return (body.query?.pages ?? [])
    .sort((a, b) => a.index - b.index)
    .flatMap(({ imageinfo: [info] = [] }) =>
      info?.thumburl
        ? [{
            url: info.thumburl,
            pageUrl: info.descriptionurl,
            author: plainText(info.extmetadata?.Artist?.value ?? "") || "Unknown author",
            license: plainText(info.extmetadata?.LicenseShortName?.value ?? ""),
          }]
        : [],
    );
}

/** Commons sends credits as HTML. Parsing this way runs no scripts and loads nothing. */
function plainText(html: string): string {
  const text = new DOMParser().parseFromString(html, "text/html").body.textContent ?? "";
  return text.replace(/\s+/g, " ").trim().slice(0, 80);
}

/** Load once so the service worker keeps a copy for offline practice. */
export function preload(url: string) {
  if (typeof Image === "undefined") return;
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.src = url;
}
