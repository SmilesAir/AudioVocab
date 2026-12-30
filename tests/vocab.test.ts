import { beforeEach, expect, it, vi } from "vitest";
import { exportBackup, readBackup, restoreBackup } from "../src/backup";
import { db, normalize, saveSettings, getSettings } from "../src/db";
import { grade } from "../src/practice/scheduler";
import { translate, TranslateError, type Translation } from "../src/services/translate";
import { ImageError, searchPictures } from "../src/services/images";
import { catchUp, deletePhrase, editPhrase, forgetLast, lookup } from "../src/vocab";

vi.mock("../src/services/images", async (original) => ({
  ...(await original<typeof import("../src/services/images")>()),
  searchPictures: vi.fn(),
}));

vi.mock("../src/services/translate", async (original) => ({
  ...(await original<typeof import("../src/services/translate")>()),
  translate: vi.fn(),
}));
const mocked = vi.mocked(translate);
const reply = (spanish: string, english: string): Translation => ({
  understood: true, spanish, english, example_es: "Ej.", example_en: "Ex.", image_query: null,
});

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  mocked.mockReset();
});

it("keeps accents apart but ignores case and punctuation", () => {
  expect(normalize("¿Cómo   estás?")).toBe("cómo estás");
  expect(normalize("papa")).not.toBe(normalize("papá"));
});

it("saves a phrase with two cards, once", async () => {
  mocked.mockResolvedValue(reply("¡Buenos días!", "good morning"));
  await (await lookup("buenos dias")).commit();
  expect(await db.cards.count()).toBe(2);
  const again = await lookup("Buenos dias");
  expect(again.say).toBe("good morning");
  await again.commit();
  expect(mocked).toHaveBeenCalledOnce(); // The repeat cost nothing.
  await (await lookup("buenos díaz")).commit(); // Misheard, corrected to the same phrase.
  expect(await db.phrases.count()).toBe(1);
});

it("saves the words before Claude answers, and respects Undo meanwhile", async () => {
  let answer!: (t: Translation) => void;
  mocked.mockReturnValue(new Promise((r) => (answer = r)));
  const result = lookup("gato");
  await vi.waitFor(async () => expect(await db.phrases.toArray()).toMatchObject([{ spanish: "gato", status: "pending" }]));
  await deletePhrase((await db.phrases.toArray())[0].id);
  answer(reply("gato", "cat"));
  await (await result).commit();
  expect(await db.phrases.count()).toBe(0);
});

it("forgets only what the latest lookup added", async () => {
  mocked.mockResolvedValue(reply("gato", "cat"));
  await (await lookup("gato")).commit();
  await lookup("gato"); // Already saved, so ignoring this must not delete it.
  await forgetLast();
  expect(await db.phrases.count()).toBe(1);

  mocked.mockResolvedValue(reply("perro", "dog"));
  const early = lookup("perro");
  await forgetLast(); // Before it has even been saved.
  await (await early).commit();
  expect((await db.phrases.toArray()).map((p) => p.spanish)).toEqual(["gato"]);

  await (await lookup("perro")).commit();
  await forgetLast();
  expect([await db.phrases.count(), await db.cards.count()]).toEqual([1, 2]);
});

it("does not save noise", async () => {
  mocked.mockResolvedValue({ ...reply("", ""), understood: false });
  await (await lookup("mmm")).commit();
  expect(await db.phrases.count()).toBe(0);
});

it("keeps a phrase when offline and translates it later", async () => {
  mocked.mockRejectedValueOnce(new TranslateError("No connection to Claude."));
  await (await lookup("gato")).commit();
  expect((await db.phrases.toArray())[0].status).toBe("pending");
  expect(await db.cards.count()).toBe(0);
  mocked.mockResolvedValue(reply("gato", "cat"));
  await catchUp();
  expect(await db.phrases.toArray()).toMatchObject([{ status: "ready", english: "cat" }]);
  expect(await db.cards.count()).toBe(2);
});

it("retries a picture by itself when the picture service was busy", async () => {
  const picture = { url: "https://upload.wikimedia.org/a.jpg", pageUrl: "https://commons.wikimedia.org/a", author: "Ana", license: "CC0" };
  vi.mocked(searchPictures).mockRejectedValueOnce(new ImageError("busy", 30)).mockResolvedValueOnce([picture]);
  mocked.mockResolvedValue({ ...reply("gato", "cat"), image_query: "cat" });
  await (await lookup("gato")).commit();
  expect((await db.phrases.toArray())[0].imageState).toBe("wanted");
  await vi.waitFor(async () => expect((await db.phrases.toArray())[0]).toMatchObject({ image: picture, imageState: "done" }));
});

it("lets a pending phrase be translated by hand, and deletes everything it owns", async () => {
  mocked.mockRejectedValue(new TranslateError("no key", true));
  const o = await lookup("perro");
  expect(o.halt).toBe(true);
  await o.commit();
  const [p] = await db.phrases.toArray();
  await editPhrase(p.id, { spanish: "perro", english: "dog", exampleEs: "", exampleEn: "" });
  expect(await db.cards.count()).toBe(2);
  await grade(`${p.id}:es-en`, 3);
  await deletePhrase(p.id);
  expect([await db.phrases.count(), await db.cards.count(), await db.reviews.count()]).toEqual([0, 0, 0]);
});

it("round-trips a backup without leaking keys", async () => {
  mocked.mockResolvedValue(reply("gato", "cat"));
  await saveSettings({ claudeKey: "secret-claude", newPerDay: 7 });
  await (await lookup("gato")).commit();
  const [card] = await db.cards.toArray();
  await grade(card.id, 3);
  const before = await db.cards.orderBy("id").toArray();
  const json = await exportBackup();
  expect(json).not.toContain("secret");

  await Promise.all([db.phrases.clear(), db.cards.clear(), db.reviews.clear()]);
  await saveSettings({ newPerDay: 1 });
  await restoreBackup(readBackup(json));
  expect(await db.cards.orderBy("id").toArray()).toEqual(before);
  expect(await db.reviews.count()).toBe(1);
  expect(await getSettings()).toMatchObject({ claudeKey: "secret-claude", newPerDay: 7 });
  expect(() => readBackup('{"app":"other"}')).toThrow("isn't a valid");
});
