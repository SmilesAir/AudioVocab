declare const __APP_VERSION__: string;

export const VERSION = typeof __APP_VERSION__ === "undefined" ? "dev" : __APP_VERSION__;
const KEY = "audiovocab-log";
const LIMIT = 120;

// Kept in localStorage, not the database, so it still works if the database is the problem.
let lines: string[] = [];
try {
  lines = JSON.parse(localStorage.getItem(KEY) ?? "[]");
} catch {
  /* No storage, or a damaged log. Start again. */
}
let latest = "";
const listeners = new Set<() => void>();

/** Record a step for troubleshooting. Never pass API keys. */
export function log(step: string) {
  latest = step;
  lines = [...lines, `${new Date().toLocaleTimeString("en-GB")} ${step}`].slice(-LIMIT);
  try {
    localStorage.setItem(KEY, JSON.stringify(lines));
  } catch {
    /* Storage is full or unavailable. */
  }
  listeners.forEach((fn) => fn());
}

export const latestStep = () => latest;
export const fullLog = () => [`AudioVocab ${VERSION}`, navigator.userAgent, ...lines].join("\n");
export const onLog = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};
