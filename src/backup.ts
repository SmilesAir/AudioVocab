import { z } from "zod";
import { db, getSettings } from "./db";

const https = z.url({ protocol: /^https$/ });
const Fsrs = z.object({
  due: z.coerce.date(),
  stability: z.number(),
  difficulty: z.number(),
  elapsed_days: z.number(),
  scheduled_days: z.number(),
  learning_steps: z.number(),
  reps: z.number(),
  lapses: z.number(),
  state: z.number().int().min(0).max(3),
  last_review: z.coerce.date().optional(),
});
const Backup = z.object({
  app: z.literal("audiovocab"),
  version: z.literal(1),
  exportedAt: z.string(),
  settings: z.object({
    model: z.enum(["claude-haiku-5-5", "claude-sonnet-5-6", "claude-opus-5-6"]),
    accent: z.enum(["es-MX", "es-CO", "es-ES", "es-US"]),
    newPerDay: z.number().int().min(0),
  }),
  phrases: z.array(
    z.object({
      id: z.string(),
      key: z.string(),
      heardKey: z.string(),
      spanish: z.string(),
      english: z.string(),
      exampleEs: z.string(),
      exampleEn: z.string(),
      imageQuery: z.string().nullable(),
      image: z
        .object({ url: https, photographer: z.string(), photographerUrl: https, pageUrl: https })
        .nullable(),
      imageState: z.enum(["wanted", "done"]),
      status: z.enum(["ready", "pending"]),
      attempts: z.number(),
      createdAt: z.number(),
    }),
  ),
  cards: z.array(
    z.object({
      id: z.string(),
      phraseId: z.string(),
      dir: z.enum(["es-en", "en-es"]),
      createdAt: z.number(),
      fsrs: Fsrs,
    }),
  ),
  reviews: z.array(
    z.object({
      id: z.string(),
      cardId: z.string(),
      phraseId: z.string(),
      at: z.number(),
      rating: z.number(),
      wasNew: z.boolean(),
    }),
  ),
});
export type Backup = z.infer<typeof Backup>;

/** API keys are left out on purpose. */
export async function exportBackup(): Promise<string> {
  const { model, accent, newPerDay } = await getSettings();
  const [phrases, cards, reviews] = await db.transaction("r", db.phrases, db.cards, db.reviews, () =>
    Promise.all([db.phrases.toArray(), db.cards.toArray(), db.reviews.toArray()]),
  );
  return JSON.stringify({
    app: "audiovocab",
    version: 1,
    exportedAt: new Date().toISOString(),
    settings: { model, accent, newPerDay },
    phrases,
    cards,
    reviews,
  });
}

export function readBackup(json: string): Backup {
  try {
    return Backup.parse(JSON.parse(json));
  } catch {
    throw new Error("That file isn't a valid AudioVocab backup. Nothing was changed.");
  }
}

/** Replaces all words and progress. API keys and usage totals on this phone are kept. */
export async function restoreBackup(b: Backup): Promise<void> {
  await db.transaction("rw", db.phrases, db.cards, db.reviews, db.settings, async () => {
    await Promise.all([db.phrases.clear(), db.cards.clear(), db.reviews.clear()]);
    await db.phrases.bulkAdd(b.phrases);
    await db.cards.bulkAdd(b.cards);
    await db.reviews.bulkAdd(b.reviews);
    await db.settings.put({ ...(await getSettings()), ...b.settings });
  });
}
