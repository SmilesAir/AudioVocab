import { useState } from "react";
import { db, type Phrase } from "../db";
import { useSavedList } from "../useSavedList";
import { PhraseEditor } from "./PhraseEditor";

const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export function Words() {
  const phrases = useSavedList("all words", () => db.phrases.orderBy("createdAt").reverse().toArray());
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<Phrase | null>(null);
  const wanted = plain(search.trim());
  const found = phrases?.filter((p) => plain(`${p.spanish} ${p.english}`).includes(wanted));

  return (
    <section>
      <h1>Words{phrases ? ` (${phrases.length})` : ""}</h1>
      <input type="search" aria-label="Search words" placeholder="Search Spanish or English" value={search} onChange={(e) => setSearch(e.target.value)} />
      {found?.length === 0 && <p className="empty">{wanted ? "No matching words." : "Words you add will appear here."}</p>}
      <ul className="words">
        {found?.map((p) => (
          <li key={p.id}>
            <button className="word" onClick={() => setEditing(p)}>
              {p.image && <img src={p.image.url} alt="" loading="lazy" crossOrigin="anonymous" />}
              <span className="grow">
                <b lang="es">{p.spanish}</b>
                <span>{p.english || "Waiting to translate"}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {editing && <PhraseEditor phrase={editing} onClose={() => setEditing(null)} />}
    </section>
  );
}
