import { useState } from "react";
import { exportBackup, readBackup, restoreBackup } from "../backup";
import { saveSettings, type Accent, type ModelId, type Settings } from "../db";
import { PRICES } from "../services/translate";
import { useSettings } from "../useSettings";
import { catchUp } from "../vocab";

export function SettingsScreen() {
  const settings = useSettings();
  return (
    <section>
      <h1>Settings</h1>
      {settings && <SettingsForm initial={settings} usage={settings.usage} />}
      <BackupTools />
    </section>
  );
}

function SettingsForm({ initial, usage }: { initial: Settings; usage: Settings["usage"] }) {
  const [form, setForm] = useState(initial);
  const [saved, setSaved] = useState(false);
  const update = (patch: Partial<Settings>) => {
    setForm({ ...form, ...patch });
    setSaved(false);
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const { claudeKey, pexelsKey, model, accent, newPerDay } = form;
        void saveSettings({ claudeKey: claudeKey.trim(), pexelsKey: pexelsKey.trim(), model, accent, newPerDay }).then(() => {
          setSaved(true);
          void catchUp();
        });
      }}
    >
      <label>
        Claude API key
        <input type="password" autoComplete="off" value={form.claudeKey} onChange={(e) => update({ claudeKey: e.target.value })} />
        <small>From platform.claude.com. Set a low monthly spend limit there. Stored only on this phone.</small>
      </label>
      <label>
        Pexels API key
        <input type="password" autoComplete="off" value={form.pexelsKey} onChange={(e) => update({ pexelsKey: e.target.value })} />
        <small>Free from pexels.com/api. Used to find pictures.</small>
      </label>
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
      <h2>Claude usage</h2>
      <p>
        {usage.calls} translations, {(usage.inputTokens + usage.outputTokens).toLocaleString()} tokens, about ${usage.cost.toFixed(4)} in total.
      </p>
    </form>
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
      <p>Your words live only on this phone. Backups include words and progress, but not your API keys.</p>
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
