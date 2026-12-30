import { useEffect, useState } from "react";
import { Listen } from "./screens/Listen";
import { Practice } from "./screens/Practice";
import { SettingsScreen } from "./screens/Settings";
import { Words } from "./screens/Words";
import { catchUp } from "./vocab";

const TABS = { Listen, Practice, Words, Settings: SettingsScreen };
type Tab = keyof typeof TABS;

export function App() {
  const [tab, setTab] = useState<Tab>("Listen");
  const Screen = TABS[tab];

  useEffect(() => {
    const run = () => void catchUp();
    const onVisible = () => document.visibilityState === "visible" && run();
    run();
    window.addEventListener("online", run);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("online", run);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  return (
    <>
      <main>
        <Screen />
      </main>
      <nav aria-label="Sections">
        {(Object.keys(TABS) as Tab[]).map((t) => (
          <button key={t} aria-current={t === tab ? "page" : undefined} onClick={() => setTab(t)}>
            {t}
          </button>
        ))}
      </nav>
    </>
  );
}
