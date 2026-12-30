import { log } from "./log";
import { db, deletePhrase, newCards, normalize, type Phrase } from "./db";
import type { Outcome } from "./listen/listenMachine";
import { ImageError, preload, searchPictures } from "./services/images";
import { whenVisible } from "./openCopies";
import { translate, TranslateError, type Translation } from "./services/translate";

const MAX_AUTO_ATTEMPTS = 5;

async function findReady(key: string): Promise<Phrase | undefined> {
  const isReady = (p: Phrase) => p.status === "ready";
  return (
    (await db.phrases.where("key").equals(key).filter(isReady).first()) ??
    (await db.phrases.where("heardKey").equals(key).filter(isReady).first())
  );
}

const alreadySaved = (p: Phrase): Outcome => ({
  spanish: p.spanish,
  say: p.english,
  message: `${p.spanish} = ${p.english} (already in your words)`,
  commit: async () => {},
});

/** What the latest lookup added, so it can be ignored even while still being saved. */
let last: { id?: string; ignored: boolean } = { ignored: false };

export async function forgetLast(): Promise<void> {
  last.ignored = true;
  if (last.id) await deletePhrase(last.id);
}

/** Saves the words first, untranslated, so nothing said is ever lost. */
export async function lookup(heard: string): Promise<Outcome> {
  const entry: typeof last = (last = { ignored: false });
  log("checking saved words");
  const known = await findReady(normalize(heard));
  if (known) return alreadySaved(known);
  log("saving what was heard");
  entry.id = await addPending(heard);
  if (entry.ignored && entry.id) await deletePhrase(entry.id);

  let t: Translation;
  try {
    t = await translate(heard);
  } catch (e) {
    const err = e instanceof TranslateError ? e : new TranslateError("Translation failed.");
    return {
      say: "Saved for later",
      message: `${err.message} "${heard}" is saved to translate later.`,
      halt: err.needsUser,
      commit: async () => {},
    };
  }
  if (!t.understood) {
    return { say: "Sorry, say that again", message: `Not sure what "${heard}" means. Not saved.`, commit: () => dropPending(heard) };
  }
  const same = await findReady(normalize(t.spanish));
  if (same) return { ...alreadySaved(same), commit: () => dropPending(heard) };
  return { spanish: t.spanish, say: t.english, message: `${t.spanish} = ${t.english}`, commit: () => addTranslated(heard, t) };
}

/** Returns the new id, or undefined if these words were already waiting. */
export async function addPending(heard: string): Promise<string | undefined> {
  const key = normalize(heard);
  return db.transaction("rw", db.phrases, async () => {
    if (await db.phrases.where("heardKey").equals(key).first()) return undefined;
    return db.phrases.add({
      id: crypto.randomUUID(),
      key,
      heardKey: key,
      spanish: heard,
      english: "",
      exampleEs: "",
      exampleEn: "",
      imageQuery: null,
      image: null,
      imageState: "done",
      status: "pending",
      attempts: 0,
      createdAt: Date.now(),
    });
  });
}

async function dropPending(heard: string): Promise<void> {
  await db.phrases.where("heardKey").equals(normalize(heard)).filter((p) => p.status === "pending").delete();
}

/** Turns the pending entry for these words into a phrase with two cards. */
export async function addTranslated(heard: string, t: Translation): Promise<void> {
  const heardKey = normalize(heard);
  const key = normalize(t.spanish);
  const id = await db.transaction("rw", db.phrases, db.cards, async () => {
    const pending = await db.phrases.where("heardKey").equals(heardKey).filter((p) => p.status === "pending").first();
    if (!pending) return null; // Undone, or already translated by catchUp.
    await db.phrases.delete(pending.id);
    if (await findReady(key)) return null;
    const phrase: Phrase = {
      id: pending.id,
      key,
      heardKey,
      spanish: t.spanish.trim(),
      english: t.english.trim(),
      exampleEs: t.example_es.trim(),
      exampleEn: t.example_en.trim(),
      imageQuery: t.image_query?.trim() || null,
      image: null,
      imageState: t.image_query?.trim() ? "wanted" : "done",
      status: "ready",
      attempts: 0,
      createdAt: pending.createdAt,
    };
    await db.phrases.add(phrase);
    await db.cards.bulkAdd(newCards(phrase.id, phrase.createdAt));
    return phrase.id;
  });
  if (id) void fetchPicture(id).catch(retryLater); // Stays "wanted" until then.
}

export async function fetchPicture(id: string): Promise<void> {
  const p = await db.phrases.get(id);
  if (!p?.imageQuery || p.imageState !== "wanted") return;
  const [image = null] = await searchPictures(p.imageQuery);
  await whenVisible();
  // Skip if the user chose or removed a picture while the search ran.
  await db.phrases.where("id").equals(id).filter((x) => x.imageState === "wanted").modify({ image, imageState: "done" });
  if (image) preload(image.url);
}

export async function retryPhrase(p: Phrase): Promise<void> {
  try {
    const t = await translate(p.spanish);
    if (!t.understood) throw new TranslateError("Claude couldn't make sense of this phrase. Edit or delete it.");
    await addTranslated(p.spanish, t);
  } catch (e) {
    const temporary = e instanceof TranslateError && (e.needsUser || e.message.startsWith("No connection"));
    if (!temporary) await db.phrases.update(p.id, { attempts: p.attempts + 1 });
    throw e;
  }
}

let catchingUp: Promise<void> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | undefined;

function retryLater(e: unknown) {
  if (!(e instanceof ImageError)) return;
  clearTimeout(retryTimer);
  retryTimer = setTimeout(() => void catchUp(), e.retryMs);
}

/** Finish work that failed earlier: translations first, then pictures. */
export function catchUp(): Promise<void> {
  return (catchingUp ??= (async () => {
    try {
      await whenVisible();
      const pending = await db.phrases.where("status").equals("pending").toArray();
      for (const p of pending) {
        await whenVisible();
        if (p.attempts < MAX_AUTO_ATTEMPTS) await retryPhrase(p);
      }
      const wanted = await db.phrases.where("imageState").equals("wanted").primaryKeys();
      for (const [i, id] of wanted.entries()) {
        if (i) await new Promise((r) => setTimeout(r, 3000)); // Go easy on a free service.
        await whenVisible();
        await fetchPicture(id);
      }
    } catch (e) {
      retryLater(e); // Otherwise still offline or no key; the next catch-up tries again.
    } finally {
      catchingUp = null;
    }
  })());
}

export async function editPhrase(
  id: string,
  patch: Pick<Phrase, "spanish" | "english" | "exampleEs" | "exampleEn">,
): Promise<void> {
  await db.transaction("rw", db.phrases, db.cards, async () => {
    const p = await db.phrases.get(id);
    if (!p) return;
    const key = normalize(patch.spanish);
    // A hand-written translation makes a pending phrase ready to practice.
    const ready = p.status === "ready" || patch.english.trim() !== "";
    await db.phrases.update(id, {
      ...patch,
      key,
      heardKey: ready ? p.heardKey : key,
      status: ready ? "ready" : "pending",
      attempts: 0,
    });
    if (ready && p.status === "pending") await db.cards.bulkPut(newCards(id, p.createdAt));
  });
}

export { deletePhrase };
