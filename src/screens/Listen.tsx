import { useEffect, useState, useSyncExternalStore } from "react";
import { db, getSettings, normalize, type Phrase } from "../db";
import { ListenMachine, type Phase } from "../listen/listenMachine";
import { latestStep, log, onLog } from "../log";
import { otherCopyOpen } from "../openCopies";
import { recognizeOnce, speak, unlockSpeech } from "../services/speech";
import { ScreenLock } from "../services/wakeLock";
import { deletePhrase, forgetLast, lookup } from "../vocab";
import { useSavedList } from "../useSavedList";
import { PhraseEditor } from "./PhraseEditor";

const LABEL: Record<Phase, string> = {
  idle: "Ready",
  listening: "Listening for Spanish",
  translating: "Translating",
  speaking: "Speaking",
  paused: "Paused",
};

export function Listen() {
  const [lockProblem, setLockProblem] = useState<string | null>(null);
  const [machine] = useState(
    () =>
      new ListenMachine({
        recognize: async (signal, onInterim) => recognizeOnce((await getSettings()).accent, signal, onInterim),
        lookup: (heard) => {
          log(`heard "${heard}"`);
          return lookup(heard);
        },
        forget: () => {
          log("ignoring the last entry");
          return forgetLast();
        },
        speak: async (text, signal, lang) => {
          log(`speaking ${lang === "es" ? "Spanish" : "English"}`);
          await speak(text, lang === "es" ? (await getSettings()).accent : "en-US", signal);
          log("finished speaking");
        },
        step: latestStep,
        lock: new ScreenLock(setLockProblem),
        sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
        now: Date.now,
      }),
  );
  const { phase, heard, message } = useSyncExternalStore(machine.subscribe, machine.getState);
  const step = useSyncExternalStore(onLog, latestStep);
  const [undoProblem, setUndoProblem] = useState<string | null>(null);
  const [otherCopy, setOtherCopy] = useState(false);
  const stuck = undoProblem !== null || message.includes('stuck at "');
  const [typed, setTyped] = useState("");
  const [editing, setEditing] = useState<Phrase | null>(null);
  const recent = useSavedList("latest words", () => db.phrases.orderBy("createdAt").reverse().limit(8).toArray());

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") machine.pause("Paused while the app was in the background.");
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      machine.stop();
    };
  }, [machine]);

  // Another open copy is the usual reason the database doesn't answer.
  useEffect(() => {
    setOtherCopy(false);
    if (!stuck) return;
    let current = true;
    void otherCopyOpen().then((open) => current && setOtherCopy(open));
    return () => void (current = false);
  }, [stuck]);

  const start = () => {
    unlockSpeech();
    machine.start();
  };
  const undo = async (p: Phrase) => {
    log(`undoing "${p.spanish}"`);
    setUndoProblem(null);
    // A stalled database never answers or fails, so say something rather than look broken.
    const slow = setTimeout(() => {
      log("undo is stuck waiting for the database");
      setUndoProblem(`Still trying to remove "${p.spanish}". If it stays, close the app fully and open it again.`);
    }, 3000);
    try {
      await deletePhrase(p.id);
      log("undone");
      setUndoProblem(null);
    } catch (e) {
      log(`undo failed: ${String(e)}`);
      setUndoProblem(`Couldn't remove "${p.spanish}". Try again.`);
      return;
    } finally {
      clearTimeout(slow);
    }
    // Leave the panel alone if it has moved on to another phrase.
    const shown = machine.getState();
    if ([p.key, p.heardKey].includes(normalize(shown.heard)) || shown.message.startsWith(`${p.spanish} = `)) {
      machine.undo(`Removed "${p.spanish}".`);
    }
  };
  const running = phase !== "idle" && phase !== "paused";

  return (
    <section className="listen">
      <h1>Listen</h1>
      <div className={`stage ${phase}`}>
        <p className="phase" role="status">{LABEL[phase]}</p>
        <p className="heard" lang="es">{heard || (phase === "idle" ? "Say it in Spanish, hear it in English." : "…")}</p>
        {phase === "translating" && <small>{step}</small>}
        {message && <p className="result">{message}</p>}
        <div className="row center">
          {!running && (
            <button className="primary big" onClick={start}>
              {phase === "paused" ? "Tap to resume" : "Start listening"}
            </button>
          )}
          {phase !== "idle" && <button className="big" onClick={() => machine.stop()}>Stop</button>}
          {running && <button className="big" disabled={!heard} onClick={() => void machine.ignore()}>Ignore last</button>}
        </div>
        {lockProblem && <p role="alert">{lockProblem}</p>}
        {otherCopy && <p role="alert">AudioVocab is also open in another tab. Close that tab, then try again.</p>}
      </div>

      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          unlockSpeech();
          void machine.submit(typed);
          setTyped("");
        }}
      >
        <input lang="es" aria-label="Type a Spanish phrase" placeholder="Or type a Spanish phrase" value={typed} onChange={(e) => setTyped(e.target.value)} />
        <button disabled={!typed.trim()}>Add</button>
      </form>

      {recent && recent.length > 0 && (
        <>
          <h2>Latest words</h2>
          {undoProblem && <p role="alert">{undoProblem}</p>}
          <ul className="words">
            {recent.map((p) => (
              <li key={p.id}>
                {p.image && <img src={p.image.url} alt="" crossOrigin="anonymous" />}
                <span className="grow">
                  <b lang="es">{p.spanish}</b>
                  <span>{p.english || "Waiting to translate"}</span>
                </span>
                <button aria-label={`Edit ${p.spanish}`} onClick={() => setEditing(p)}>Edit</button>
                {/* Undo is for fresh mistakes; older words are deleted from the editor, with a warning. */}
                {Date.now() - p.createdAt < 60 * 60_000 && (
                  <button aria-label={`Undo ${p.spanish}`} onClick={() => void undo(p)}>Undo</button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {editing && <PhraseEditor phrase={editing} onClose={() => setEditing(null)} />}
    </section>
  );
}
