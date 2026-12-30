import { beforeEach, expect, it } from "vitest";
import { Rating, State } from "ts-fsrs";
import { db, newCards } from "../src/db";
import { buildQueue, dayStart, formatInterval, grade, loadQueue } from "../src/practice/scheduler";

const noon = new Date(2026, 5, 10, 12);
const later = (ms: number) => new Date(noon.getTime() + ms);
beforeEach(() => Promise.all(db.tables.map((t) => t.clear())));

it("starts the day at 4am", () => {
  expect(dayStart(new Date(2026, 5, 10, 2)).getDate()).toBe(9);
  expect(dayStart(new Date(2026, 5, 10, 5)).getDate()).toBe(10);
});

it("limits new cards per day and resets the next day", async () => {
  await db.cards.bulkAdd([...newCards("a", 1), ...newCards("b", 2)]);
  let q = await loadQueue(2, noon);
  expect(q.counts.fresh).toBe(2);
  await grade(q.next!.id, Rating.Easy, noon);
  q = await loadQueue(2, noon);
  expect(q.next!.phraseId).toBe("b"); // Not the other side of "a", which was just seen.
  await grade(q.next!.id, Rating.Easy, noon);
  expect((await loadQueue(2, noon)).next).toBeNull();
  expect((await loadQueue(2, later(864e5))).counts.fresh).toBe(2);
});

it("schedules the two directions separately", async () => {
  await db.cards.bulkAdd(newCards("a", 1));
  await grade("a:es-en", Rating.Easy, noon);
  expect((await db.cards.get("a:es-en"))!.fsrs.state).toBe(State.Review);
  expect((await db.cards.get("a:en-es"))!.fsrs.state).toBe(State.New);
});

it("brings back a failed card after learn-ahead, and a review on its due day", async () => {
  await db.cards.add(newCards("a", 1)[0]);
  await grade("a:es-en", Rating.Again, noon);
  expect((await loadQueue(20, later(1000))).next?.id).toBe("a:es-en");
  await grade("a:es-en", Rating.Easy, later(60_000));
  const card = (await db.cards.get("a:es-en"))!;
  const today = { newSeen: 0, phraseIds: new Set<string>() };
  expect(buildQueue([card], today, 20, later(120_000)).next).toBeNull();
  expect(buildQueue([card], today, 20, dayStart(card.fsrs.due)).next).not.toBeNull();
});

it("formats intervals like Anki", () => {
  expect([1e3, 6e5, 36e5, 3 * 864e5, 60 * 864e5, 730 * 864e5].map((ms) => formatInterval(noon, later(ms)))).toEqual(
    ["<1m", "10m", "1h", "3d", "2mo", "2y"],
  );
});
