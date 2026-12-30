import { expect, it, vi } from "vitest";
import { ScreenLock } from "../src/services/wakeLock";

class Sentinel extends EventTarget {
  released = false;
  async release() {
    if (this.released) return;
    this.released = true;
    this.dispatchEvent(new Event("release"));
  }
}
const tick = () => new Promise((r) => setTimeout(r, 0));

function setup() {
  const given: Sentinel[] = [];
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible" as DocumentVisibilityState });
  const request = vi.fn(async () => {
    const s = new Sentinel();
    given.push(s);
    return s as unknown as WakeLockSentinel;
  });
  const problem = vi.fn();
  return { given, doc, request, problem, lock: new ScreenLock(problem, { request }, doc as unknown as Document) };
}

it("takes the lock again after the app was hidden, and releases on stop", async () => {
  const { given, doc, lock, request } = setup();
  lock.acquire();
  await tick();
  doc.visibilityState = "hidden";
  await given[0].release();
  await tick();
  expect(request).toHaveBeenCalledTimes(1);
  doc.visibilityState = "visible";
  doc.dispatchEvent(new Event("visibilitychange"));
  await tick();
  expect(given[1].released).toBe(false);
  lock.release();
  await tick();
  expect(given[1].released).toBe(true);
  expect(request).toHaveBeenCalledTimes(2);
});

it("releases a lock that arrives after stop", async () => {
  const { given, lock } = setup();
  lock.acquire();
  lock.release();
  await tick();
  expect(given[0].released).toBe(true);
});

it("warns when the phone refuses", async () => {
  const { lock, request, problem } = setup();
  request.mockRejectedValue(new Error("battery saver"));
  lock.acquire();
  await tick();
  expect(problem).toHaveBeenCalledWith(expect.stringContaining("Battery saver"));
});
