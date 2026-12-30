import { getSettings, type Picture } from "../db";

interface PexelsPhoto {
  url: string;
  photographer: string;
  photographer_url: string;
  src: { medium: string };
}

export class ImageError extends Error {}

export async function searchPictures(query: string, count = 1): Promise<Picture[]> {
  const { pexelsKey } = await getSettings();
  if (!pexelsKey) throw new ImageError("Add your Pexels key in Settings.");
  const params = new URLSearchParams({ query, per_page: String(count) });
  let res: Response;
  try {
    res = await fetch(`https://api.pexels.com/v1/search?${params}`, {
      headers: { Authorization: pexelsKey },
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new ImageError("No connection to Pexels.");
  }
  if (res.status === 401 || res.status === 403) throw new ImageError("Pexels rejected the key.");
  if (res.status === 429) throw new ImageError("Pexels limit reached. Try again later.");
  if (!res.ok) throw new ImageError(`Pexels error ${res.status}.`);
  const body = (await res.json()) as { photos: PexelsPhoto[] };
  return body.photos.map((p) => ({
    url: p.src.medium,
    photographer: p.photographer,
    photographerUrl: p.photographer_url,
    pageUrl: p.url,
  }));
}

/** Load once so the service worker keeps a copy for offline practice. */
export function preload(url: string) {
  if (typeof Image === "undefined") return;
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.src = url;
}
