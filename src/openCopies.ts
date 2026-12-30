import { useEffect, useState } from "react";

// The installed app and a browser tab share one database. Chrome can freeze a hidden copy
// in the middle of a save, which blocks the other copy until the hidden one is opened again.
// So a hidden copy must not start any database work.

const hidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";

/** Resolves at once if this copy is on screen, otherwise when it next is. */
export function whenVisible(): Promise<void> {
  if (!hidden()) return Promise.resolve();
  return new Promise((resolve) => {
    const check = () => {
      if (hidden()) return;
      document.removeEventListener("visibilitychange", check);
      resolve();
    };
    document.addEventListener("visibilitychange", check);
  });
}

export function useVisible(): boolean {
  const [visible, setVisible] = useState(!hidden());
  useEffect(() => {
    const update = () => setVisible(!hidden());
    update();
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  return visible;
}

const NAME = "audiovocab-open";

/** Every open copy holds this shared lock, so copies can be counted even while frozen. */
export function announceCopy(): void {
  void navigator.locks?.request(NAME, { mode: "shared" }, () => new Promise(() => {})).catch(() => {});
}

export async function otherCopyOpen(): Promise<boolean> {
  const { held = [] } = (await navigator.locks?.query()) ?? {};
  return held.filter((l) => l.name === NAME).length > 1;
}
