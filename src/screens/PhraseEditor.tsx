import { useEffect, useRef, useState } from "react";
import { db, type Phrase, type Picture } from "../db";
import { preload, searchPictures } from "../services/images";
import { deletePhrase, editPhrase, retryPhrase } from "../vocab";

export function PhraseEditor({ phrase, onClose }: { phrase: Phrase; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState({
    spanish: phrase.spanish,
    english: phrase.english,
    exampleEs: phrase.exampleEs,
    exampleEn: phrase.exampleEn,
  });
  const [image, setImage] = useState<Picture | null>(phrase.image);
  const [imageTouched, setImageTouched] = useState(false);
  const [query, setQuery] = useState(phrase.imageQuery ?? phrase.english);
  const [choices, setChoices] = useState<Picture[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);

  const attempt = async (work: () => Promise<void>) => {
    setBusy(true);
    setMessage("");
    try {
      await work();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };
  const choose = (p: Picture | null) => {
    setImage(p);
    setImageTouched(true);
  };
  const field = (name: keyof typeof text, label: string, lang: string) => (
    <label>
      {label}
      <input lang={lang} value={text[name]} onChange={(e) => setText({ ...text, [name]: e.target.value })} />
    </label>
  );

  return (
    <dialog ref={dialog} onClose={onClose} aria-label="Edit phrase">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void attempt(async () => {
            if (!text.spanish.trim()) throw new Error("The Spanish can't be empty.");
            if (phrase.status === "ready" && !text.english.trim()) throw new Error("The English can't be empty.");
            await editPhrase(phrase.id, text);
            if (imageTouched) {
              await db.phrases.update(phrase.id, { image, imageState: "done" });
              if (image) preload(image.url);
            }
            onClose();
          });
        }}
      >
        {field("spanish", "Spanish", "es")}
        {field("english", "English", "en")}
        {field("exampleEs", "Example in Spanish", "es")}
        {field("exampleEn", "Example in English", "en")}

        {phrase.status === "pending" && (
          <button type="button" disabled={busy} onClick={() => attempt(async () => {
            await retryPhrase(phrase);
            onClose();
          })}>
            Translate now
          </button>
        )}

        <fieldset>
          <legend>Picture</legend>
          {image && (
            <div className="current-picture">
              <img src={image.url} alt="Current picture" crossOrigin="anonymous" />
              <button type="button" onClick={() => choose(null)}>Remove picture</button>
            </div>
          )}
          <div className="row">
            <input aria-label="Picture search" value={query} onChange={(e) => setQuery(e.target.value)} />
            <button type="button" disabled={busy || !query.trim()} onClick={() => attempt(async () => {
              const found = await searchPictures(query.trim(), 9);
              setChoices(found);
              if (!found.length) setMessage("No pictures found. Try other words.");
            })}>
              Find pictures
            </button>
          </div>
          <div className="choices">
            {choices.map((c) => (
              <button type="button" key={c.url} aria-pressed={c.url === image?.url} aria-label={`Use photo by ${c.author}`} onClick={() => choose(c)}>
                <img src={c.url} alt="" crossOrigin="anonymous" />
              </button>
            ))}
          </div>
          {choices.length > 0 && (
            <small>
              Photos from <a href="https://commons.wikimedia.org" target="_blank" rel="noreferrer">Wikimedia Commons</a>
            </small>
          )}
        </fieldset>

        {message && <p role="alert">{message}</p>}
        <div className="row spread">
          <button type="button" className="danger" onClick={() => {
            if (confirm(`Delete "${phrase.spanish}" and its practice history?`)) void deletePhrase(phrase.id).then(onClose);
          }}>
            Delete
          </button>
          <span className="row">
            <button type="button" onClick={onClose}>Cancel</button>
            <button className="primary" disabled={busy}>Save</button>
          </span>
        </div>
      </form>
    </dialog>
  );
}
