import { afterEach, expect, it, vi } from "vitest";
import { ImageError, searchPictures } from "../src/services/images";

const busy = () => Response.json({ error: { code: "cirrussearch-too-busy-error" } });
const none = () => Response.json({ batchcomplete: true });
const stub = (...replies: (() => Response)[]) => {
  const fetch = vi.fn(async () => replies.shift()!());
  vi.stubGlobal("fetch", fetch);
  return fetch;
};
afterEach(() => vi.unstubAllGlobals());

it("tries again when Wikimedia says it is too busy", async () => {
  const fetch = stub(busy, busy, none);
  expect(await searchPictures("cat", 1, 0)).toEqual([]);
  expect(fetch).toHaveBeenCalledTimes(3);
});

it("gives up after three busy replies instead of reporting no pictures", async () => {
  stub(busy, busy, busy);
  await expect(searchPictures("cat", 1, 0)).rejects.toThrow("busy");
});

it("stops at once when rate limited, and waits as long as it is told", async () => {
  const fetch = stub(() => new Response("", { status: 429, headers: { "retry-after": "120" } }));
  const error = await searchPictures("cat", 1, 0).catch((e) => e);
  expect(error).toBeInstanceOf(ImageError);
  expect(error.retryMs).toBe(120_000);
  expect(fetch).toHaveBeenCalledTimes(1);
});
