import { useState } from "react";
import { exportBackup, readBackup, restoreBackup } from "../backup";
import { saveSettings, type Accent, type ModelId, type Settings } from "../db";
import { fullLog, VERSION } from "../log";
import { cleanKey, keyProblem, PRICES, translate } from "../services/translate";
import { useSettings } from "../useSettings";
import { catchUp } from "../vocab";

export function SettingsScreen() {
  const settings = useSettings();
  return (
    <section>
      <h1>Settings</h1>
      {settings && <SettingsForm initial={settings} usage={settings.usage} />}
      <BackupTools />
      <Troubleshooting />
    </section>
  );
}

function SettingsForm({ initial, usage }: { initial: Settings; usage: Settings["usage"] }) {
  const [form, setForm] = useState(initial);
  const [saved, setSaved] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [check, setCheck] = useState<{ ok: boolean; text: string } | null>(null);

  // One tiny real translation (about $0.0002) proves the key, credit and model all work.
  const checkKey = async (key: string) => {
    if (!key) return;
    const problem = keyProblem(key);
    if (problem) return setCheck({ ok: false, text: problem });
    setCheck({ ok: true, text: "Checking the key with Claude…" });
    try {
      await translate("hola");
      setCheck({ ok: true, text: "The key works." });
      void catchUp();
    } catch (e) {
      setCheck({ ok: false, text: e instanceof Error ? e.message : "The key couldn't be checked." });
    }
  };
  const update = (patch: Partial<Settings>) => {
    setForm({ ...form, ...patch });
    setSaved(false);
    setCheck(null);
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const { model, accent, newPerDay } = form;
        const claudeKey = cleanKey(form.claudeKey);
        void saveSettings({ claudeKey, model, accent, newPerDay }).then(() => {
          setForm({ ...form, claudeKey });
          setSaved(true);
          void checkKey(claudeKey);
        });
      }}
    >
      <label>
        Claude API key
        <input type={showKey ? "text" : "password"} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={form.claudeKey} onChange={(e) => update({ claudeKey: e.target.value })} />
        <small>From platform.claude.com. Set a low monthly spend limit there. Stored only on this phone.</small>
      </label>
      <button type="button" className="show-key" onClick={() => setShowKey(!showKey)}>{showKey ? "Hide key" : "Show key"}</button>
      <label>
        Translation model
        <select value={form.model} onChange={(e) => update({ model: e.target.value as ModelId })}>
          {Object.entries(PRICES).map(([id, p]) => <option key={id} value={id}>{p.label}</option>)}
        </select>
      </label>
      <label>
        Spanish accent
        <select value={form.accent} onChange={(e) => update({ accent: e.target.value as Accent })}>
          <option value="es-MX">Mexico</option>
          <option value="es-CO">Colombia (Medellín)</option>
          <option value="es-ES">Spain</option>
          <option value="es-US">United States</option>
        </select>
      </label>
      <label>
        New cards per day
        <input type="number" inputMode="numeric" min={0} max={999} required value={form.newPerDay} onChange={(e) => update({ newPerDay: Math.max(0, Math.floor(Number(e.target.value))) })} />
        <small>Each phrase makes two cards, so 20 cards covers 10 phrases.</small>
      </label>
      <button className="primary">Save settings</button>
      {saved && <p role="status">Settings saved.</p>}
      {check && <p role={check.ok ? "status" : "alert"}>{check.text}</p>}
      <h2>Claude usage</h2>
      <p>
        {usage.calls} translations, {(usage.inputTokens + usage.outputTokens).toLocaleString()} tokens, about ${usage.cost.toFixed(4)} in total.
      </p>
    </form>
  );
}

function Troubleshooting() {
  const [text, setText] = useState("");
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <h2>Troubleshooting</h2>
      <p>Version {VERSION}</p>
      <p>The log lists recent steps and the phrases you said. It never includes your API key.</p>
      <div className="row">
        <button onClick={() => setText(fullLog())}>Show log</button>
        {text && <button onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true), () => {})}>{copied ? "Copied" : "Copy log"}</button>}
      </div>
      {text && <pre>{text}</pre>}
    </div>
  );
}

function BackupTools() {
  const [message, setMessage] = useState("");
  const download = async () => {
    const url = URL.createObjectURL(new Blob([await exportBackup()], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `audiovocab-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };
  const upload = async (file: File) => {
    try {
      const backup = readBackup(await file.text());
      if (!confirm(`Replace everything on this phone with ${backup.phrases.length} phrases from the backup?`)) return;
      await restoreBackup(backup);
      setMessage(`Restored ${backup.phrases.length} ${backup.phrases.length === 1 ? "phrase" : "phrases"}.`);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "The backup couldn't be restored.");
    }
  };
  return (
    <div className="backup">
      <h2>Backup</h2>
      <p>Your words live only on this phone. Backups include words and progress, but not your API key.</p>
      <button onClick={() => void download()}>Export backup</button>
      <label>
        Import backup
        <input type="file" accept="application/json,.json" onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void upload(file);
        }} />
      </label>
      {message && <p role="status">{message}</p>}
    </div>
  );
}
