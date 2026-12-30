import { useCallback, useEffect, useRef, useState } from "react";
import { Rating, type Grade } from "ts-fsrs";
import { db, type Phrase, type StudyCard } from "../db";
import { formatInterval, grade, loadQueue, preview, type Queue } from "../practice/scheduler";
import { speak } from "../services/speech";
import { useSettings } from "../useSettings";
import { PhotoCard } from "./PhotoCard";

const GRADES: [Grade, string][] = [
  [Rating.Again, "Again"],
  [Rating.Hard, "Hard"],
  [Rating.Good, "Good"],
  [Rating.Easy, "Easy"],
];

interface View {
  card: StudyCard | null;
  phrase: Phrase | null;
  counts: Queue["counts"];
  total: number;
}

export function Practice() {
  const settings = useSettings();
  const [view, setView] = useState<View | null>(null);
  const [shown, setShown] = useState(false);
  const grading = useRef(false);
  const newPerDay = settings?.newPerDay;

  const load = useCallback(async () => {
    if (newPerDay === undefined) return;
    const q = await loadQueue(newPerDay);
    const phrase = q.next ? ((await db.phrases.get(q.next.phraseId)) ?? null) : null;
    setShown(false);
    setView({ card: q.next, phrase, counts: q.counts, total: await db.cards.count() });
  }, [newPerDay]);

  useEffect(() => void load(), [load]);
  // When nothing is due yet, look again so a learning card appears by itself.
  useEffect(() => {
    if (!view || view.card) return;
    const t = setInterval(() => document.visibilityState === "visible" && void load(), 30_000);
    return () => clearInterval(t);
  }, [view, load]);

  const { card, phrase } = view ?? {};
  const toEnglish = card?.dir === "es-en";
  const accent = settings?.accent ?? "es-MX";
  const spanishVisible = Boolean(phrase) && (toEnglish || shown);

  // Read the Spanish aloud as soon as it appears, on whichever side that is.
  useEffect(() => {
    if (!spanishVisible || !phrase) return;
    const stop = new AbortController();
    void speak(phrase.spanish, accent, stop.signal);
    return () => stop.abort();
  }, [spanishVisible, phrase, accent]);

  if (!view) return <section><h1>Practice</h1></section>;
  if (!card || !phrase) {
    const { learning } = view.counts;
    return (
      <section>
        <h1>Practice</h1>
        <div className="empty">
          {view.total === 0 ? (
            <p>No cards yet. Add your first phrase from the Listen tab.</p>
          ) : (
            <>
              <p>You're done for now.</p>
              <p>{learning > 0 ? `${learning} more due later today.` : "New cards and reviews return tomorrow. You can raise the daily limit in Settings."}</p>
            </>
          )}
        </div>
      </section>
    );
  }

  const now = new Date();
  const options = preview(card, now);
  const rate = async (g: Grade) => {
    if (grading.current) return; // A double tap must not grade twice.
    grading.current = true;
    try {
      await grade(card.id, g);
      await load();
    } finally {
      grading.current = false;
    }
  };

  const spanish = (
    <div className="side">
      <p className="term" lang="es">{phrase.spanish}</p>
      <button onClick={() => void speak(phrase.spanish, accent)}>Play audio</button>
    </div>
  );
  const english = <p className="term">{phrase.english}</p>;

  return (
    <section className="practice">
      <p className="counts">
        <span className="new">{view.counts.fresh} new</span>
        <span className="learning">{view.counts.learning} learning</span>
        <span className="review">{view.counts.review} review</span>
      </p>
      <article className="card" key={card.id} data-dir={card.dir}>
        {phrase.image && <PhotoCard image={phrase.image} />}
        {toEnglish ? spanish : english}
        {shown && (
          <div className="answer">
            {toEnglish ? english : spanish}
            {phrase.exampleEs && (
              <p className="example">
                <span lang="es">{phrase.exampleEs}</span>
                <span>{phrase.exampleEn}</span>
              </p>
            )}
          </div>
        )}
      </article>
      <div className="grades">
        {shown ? (
          GRADES.map(([g, name]) => (
            <button key={name} className={name.toLowerCase()} onClick={() => void rate(g)}>
              <b>{name}</b> <small>{formatInterval(now, options[g].card.due)}</small>
            </button>
          ))
        ) : (
          <button className="primary big" onClick={() => setShown(true)}>Show answer</button>
        )}
      </div>
    </section>
  );
}
