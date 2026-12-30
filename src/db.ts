import Dexie, { type EntityTable } from "dexie";
import { createEmptyCard, type Card } from "ts-fsrs";
import { log } from "./log";

export type Direction = "es-en" | "en-es";
export type ModelId = "claude-haiku-5-5" | "claude-sonnet-5-6" | "claude-opus-5-6";
export type Accent = "es-MX" | "es-CO" | "es-ES" | "es-US";

export interface Picture {
  url: string;
  pageUrl: string;
  author: string;
  license: string;
}

export interface Phrase {
  id: string;
  /** Normalised Spanish, used to spot duplicates. */
  key: string;
  /** Normalised text as the phone heard it, so repeats skip a Claude call. */
  heardKey: string;
  spanish: string;
  english: string;
  exampleEs: string;
  exampleEn: string;
  imageQuery: string | null;
  image: Picture | null;
  /** "wanted" means a search still has to run (offline, or the picture service was busy). */
  imageState: "wanted" | "done";
  /** Pending phrases have no translation yet, and no cards. */
  status: "ready" | "pending";
  attempts: number;
  createdAt: number;
}

export interface StudyCard {
  id: string;
  phraseId: string;
  dir: Direction;
  createdAt: number;
  fsrs: Card;
}

export interface Review {
  id: string;
  cardId: string;
  phraseId: string;
  at: number;
  rating: number;
  wasNew: boolean;
}

export interface Settings {
  id: "main";
  claudeKey: string;
  model: ModelId;
  accent: Accent;
  newPerDay: number;
  usage: { calls: number; inputTokens: number; outputTokens: number; cost: number };
}

export const DEFAULT_SETTINGS: Settings = {
  id: "main",
  claudeKey: "",
  model: "claude-haiku-5-5",
  accent: "es-MX",
  newPerDay: 20,
  usage: { calls: 0, inputTokens: 0, outputTokens: 0, cost: 0 },
};

export const db = new Dexie("audiovocab") as Dexie & {
  phrases: EntityTable<Phrase, "id">;
  cards: EntityTable<StudyCard, "id">;
  reviews: EntityTable<Review, "id">;
  settings: EntityTable<Settings, "id">;
};

db.version(1).stores({
  phrases: "id, key, heardKey, status, imageState, createdAt",
  cards: "id, phraseId",
  reviews: "id, cardId, phraseId, at",
  settings: "id",
});

db.on("blocked", () => log("database blocked by another open copy of the app"));
db.on("close", () => log("database closed by the browser"));

export async function getSettings(): Promise<Settings> {
  return { ...DEFAULT_SETTINGS, ...(await db.settings.get("main")) };
}

export async function saveSettings(patch: Partial<Settings>): Promise<void> {
  await db.transaction("rw", db.settings, async () => {
    await db.settings.put({ ...(await getSettings()), ...patch, id: "main" });
  });
}

/** Accents stay, because "papa" and "papá" are different words. */
export function normalize(text: string): string {
  return text
    .normalize("NFC")
    .toLocaleLowerCase("es")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function newCards(phraseId: string, createdAt: number): StudyCard[] {
  return (["es-en", "en-es"] as const).map((dir) => ({
    id: `${phraseId}:${dir}`,
    phraseId,
    dir,
    createdAt,
    fsrs: createEmptyCard(new Date(createdAt)),
  }));
}

export async function deletePhrase(id: string): Promise<void> {
  await db.transaction("rw", db.phrases, db.cards, db.reviews, async () => {
    await db.phrases.delete(id);
    await db.cards.where("phraseId").equals(id).delete();
    await db.reviews.where("phraseId").equals(id).delete();
  });
}
