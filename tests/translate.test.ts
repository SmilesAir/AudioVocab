import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { db, saveSettings } from "../src/db";
import { cleanKey, keyProblem, translate } from "../src/services/translate";

const failure = (status: number, message: string, headers = {}) => () =>
  Response.json({ type: "error", error: { type: "x", message } }, { status, headers });
const stub = (reply: (url: string, init: RequestInit) => Response | Promise<Response>) =>
  vi.stubGlobal("fetch", vi.fn(reply));

beforeEach(async () => {
  await db.settings.clear();
  await saveSettings({ claudeKey: "sk-ant-api03-x" });
});
afterEach(() => vi.unstubAllGlobals());

it("passes on the reason Claude gives", async () => {
  stub(failure(401, "invalid x-api-key"));
  await expect(translate("gato")).rejects.toMatchObject({ message: expect.stringContaining("invalid x-api-key"), needsUser: true });
  stub(failure(400, "Your credit balance is too low."));
  await expect(translate("gato")).rejects.toMatchObject({ message: expect.stringContaining("credit balance"), needsUser: true });
});

it("gives up at the deadline when told to wait a long time", async () => {
  stub(failure(429, "slow down", { "retry-after": "600" }));
  await expect(translate("gato", 200)).rejects.toThrow("too long");
});

it("gives up at the deadline when Claude never answers", async () => {
  stub((_url, init) => new Promise((_, reject) => init.signal!.addEventListener("abort", () => reject(init.signal!.reason))));
  await expect(translate("gato", 200)).rejects.toThrow("too long");
});

it("gives up at the deadline when a reply stalls halfway", async () => {
  stub((_url, init) => new Response(new ReadableStream({
    start(c) {
      c.enqueue(new TextEncoder().encode("{"));
      init.signal!.addEventListener("abort", () => c.error(init.signal!.reason));
    },
  }), { status: 400, headers: { "content-type": "application/json" } }));
  await expect(translate("gato", 200)).rejects.toMatchObject({ message: expect.stringContaining("too long"), needsUser: false });
});

it("cleans pasted keys and recognises the wrong kind", () => {
  expect(cleanKey(" sk-ant-\u200bapi03\n-x ")).toBe("sk-ant-api03-x");
  expect(keyProblem("sk-ant-api03-x")).toBeNull();
  expect(keyProblem("sk-ant-admin01-x")).toContain("Admin");
  expect(keyProblem("abc")).toContain("sk-ant-");
});
