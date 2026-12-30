import { fsrs, State, type Grade } from "ts-fsrs";
import { db, type StudyCard } from "../db";

const engine = fsrs({ enable_fuzz: true });
const LEARN_AHEAD_MS = 20 * 60_000;
const DAY_STARTS_AT = 4; // Like Anki, so late-night practice counts as the same day.

export function dayStart(now: Date): Date {
  const d = new Date(now);
  d.setHours(d.getHours() - DAY_STARTS_AT);
  d.setHours(DAY_STARTS_AT, 0, 0, 0);
  return d;
}

export interface Queue {
  next: StudyCard | null;
  counts: { fresh: number; learning: number; review: number };
}

export function buildQueue(
  cards: StudyCard[],
  today: { newSeen: number; phraseIds: Set<string> },
  newPerDay: number,
  now: Date,
): Queue {
  const tomorrow = dayStart(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const byDue = (a: StudyCard, b: StudyCard) => a.fsrs.due.getTime() - b.fsrs.due.getTime();

  const learning = cards
    .filter((c) => c.fsrs.state === State.Learning || c.fsrs.state === State.Relearning)
    .filter((c) => c.fsrs.due < tomorrow || c.fsrs.due.getTime() <= now.getTime() + LEARN_AHEAD_MS)
    .sort(byDue);
  const review = cards.filter((c) => c.fsrs.state === State.Review && c.fsrs.due < tomorrow).sort(byDue);
  // One direction gives the other away, so phrases already seen today go last.
  const seen = (c: StudyCard) => Number(today.phraseIds.has(c.phraseId));
  const fresh = cards
    .filter((c) => c.fsrs.state === State.New)
    .sort((a, b) => seen(a) - seen(b) || a.createdAt - b.createdAt || b.dir.localeCompare(a.dir))
    .slice(0, Math.max(0, newPerDay - today.newSeen));

  const dueNow = learning.find((c) => c.fsrs.due <= now);
  const ahead = learning.find((c) => c.fsrs.due.getTime() <= now.getTime() + LEARN_AHEAD_MS);
  return {
    next: dueNow ?? review[0] ?? fresh[0] ?? ahead ?? null,
    counts: { fresh: fresh.length, learning: learning.length, review: review.length },
  };
}

export async function loadQueue(newPerDay: number, now = new Date()): Promise<Queue> {
  const [cards, reviews] = await Promise.all([
    db.cards.toArray(),
    db.reviews.where("at").aboveOrEqual(dayStart(now).getTime()).toArray(),
  ]);
  return buildQueue(
    cards,
    { newSeen: reviews.filter((r) => r.wasNew).length, phraseIds: new Set(reviews.map((r) => r.phraseId)) },
    newPerDay,
    now,
  );
}

export const preview = (card: StudyCard, now: Date) => engine.repeat(card.fsrs, now);

export async function grade(cardId: string, rating: Grade, now = new Date()): Promise<void> {
  await db.transaction("rw", db.cards, db.reviews, async () => {
    const card = await db.cards.get(cardId);
    if (!card) return;
    const { card: fsrsCard } = engine.next(card.fsrs, now, rating);
    await db.cards.update(cardId, { fsrs: fsrsCard });
    await db.reviews.add({
      id: crypto.randomUUID(),
      cardId,
      phraseId: card.phraseId,
      at: now.getTime(),
      rating,
      wasNew: card.fsrs.state === State.New,
    });
  });
}

export function formatInterval(from: Date, to: Date): string {
  const min = (to.getTime() - from.getTime()) / 60_000;
  if (min < 1) return "<1m";
  if (min < 60) return `${Math.round(min)}m`;
  if (min < 60 * 24) return `${Math.round(min / 60)}h`;
  const days = Math.round(min / (60 * 24));
  if (days < 30) return `${days}d`;
  if (days < 365) return `${(days / 30).toFixed(1).replace(/\.0$/, "")}mo`;
  return `${(days / 365).toFixed(1).replace(/\.0$/, "")}y`;
}
