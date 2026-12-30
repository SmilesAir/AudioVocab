import type { RecognizeResult } from "../listen/listenMachine";

// Chrome's SpeechRecognition isn't in the standard TypeScript DOM types.
interface Recognition extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
}
interface ResultEvent extends Event {
  results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
}

function recognitionClass(): (new () => Recognition) | undefined {
  const w = window as unknown as Record<string, new () => Recognition>;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

export const canListen = () => recognitionClass() !== undefined;

/**
 * Listen for one phrase. Resolves only once the microphone session has closed,
 * so the app never speaks into an open mic.
 */
export function recognizeOnce(
  lang: string,
  signal: AbortSignal,
  onInterim: (text: string) => void,
): Promise<RecognizeResult> {
  const Recognition = recognitionClass();
  if (!Recognition) {
    return Promise.resolve({ kind: "error", fatal: true, message: "This browser can't listen. Open the app in Chrome." });
  }
  return new Promise((resolve) => {
    const rec = new Recognition();
    rec.lang = lang;
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    let final = "";
    let interim = "";
    let failure: RecognizeResult | null = null;
    let done = false;
    let closing: ReturnType<typeof setTimeout> | undefined;

    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(watchdog);
      clearTimeout(closing);
      signal.removeEventListener("abort", onAbort);
      const text = (final || interim).trim();
      if (signal.aborted) resolve({ kind: "silence" });
      else if (text) resolve({ kind: "result", text });
      else resolve(failure ?? { kind: "silence" });
    };
    // Some Android versions never fire "end", so don't wait for it forever.
    const close = (how: "stop" | "abort") => {
      try {
        rec[how]();
      } catch {
        /* already stopped */
      }
      closing ??= setTimeout(finish, 1000);
    };
    const onAbort = () => close("abort");
    const watchdog = setTimeout(() => close("abort"), 30_000);

    rec.addEventListener("result", (e) => {
      if (final) return; // Android can deliver the same final result twice.
      const { results } = e as ResultEvent;
      // Android resends the whole phrase in each result, so use the latest, not a join.
      const latest = results[results.length - 1];
      const text = latest?.[0]?.transcript ?? "";
      if (!text.trim()) return;
      if (latest.isFinal) {
        final = text;
        close("stop");
      } else interim = text;
      onInterim(text);
    });
    rec.addEventListener("error", (e) => {
      failure = describe((e as Event & { error: string }).error);
    });
    rec.addEventListener("end", finish);
    signal.addEventListener("abort", onAbort);
    if (signal.aborted) return finish();
    try {
      rec.start();
    } catch {
      failure = { kind: "error", fatal: false, message: "The microphone is busy." };
      finish();
    }
  });
}

function describe(code: string): RecognizeResult {
  switch (code) {
    case "no-speech":
    case "aborted":
      return { kind: "silence" };
    case "not-allowed":
    case "service-not-allowed":
      return { kind: "error", fatal: true, message: "Microphone access is blocked. Allow it in Chrome's site settings." };
    case "audio-capture":
      return { kind: "error", fatal: true, message: "No microphone is available." };
    case "language-not-supported":
      return { kind: "error", fatal: true, message: "This Spanish accent isn't supported here. Pick another in Settings." };
    case "network":
      return { kind: "error", fatal: false, message: "Speech recognition needs an internet connection." };
    default:
      return { kind: "error", fatal: false, message: `Listening failed (${code}).` };
  }
}

const LATIN_AMERICAN = ["es-co", "es-us", "es-419", "es-mx"];

/** Few phones have a Colombian voice, so prefer another Latin American one to Spain. */
export function pickVoice(lang: string, voices = speechSynthesis.getVoices()): SpeechSynthesisVoice | undefined {
  const tag = (v: SpeechSynthesisVoice) => v.lang.replace("_", "-").toLowerCase();
  const want = lang.toLowerCase();
  const near = want === "es-co" ? LATIN_AMERICAN : [want];
  for (const l of near) {
    const match = voices.find((v) => tag(v) === l);
    if (match) return match;
  }
  return voices.find((v) => tag(v).startsWith(want.slice(0, 2)));
}

// Held here because Chrome can garbage-collect a speaking utterance and lose its events.
let current: SpeechSynthesisUtterance | null = null;

/** Always resolves, even if the phone's speech engine fails or stalls. */
export function speak(text: string, lang: string, signal?: AbortSignal): Promise<void> {
  if (!("speechSynthesis" in window) || signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    const voice = pickVoice(lang);
    if (voice) {
      u.voice = voice;
      u.lang = voice.lang; // Some Android versions follow lang and ignore voice.
    }
    const done = () => {
      clearTimeout(watchdog);
      signal?.removeEventListener("abort", cancel);
      if (current === u) current = null;
      resolve();
    };
    const cancel = () => {
      speechSynthesis.cancel();
      done();
    };
    const watchdog = setTimeout(cancel, 5000 + text.length * 150);
    u.onend = done;
    u.onerror = done;
    signal?.addEventListener("abort", cancel);
    current = u;
    speechSynthesis.speak(u);
  });
}

/** Chrome only allows speech after a tap, so spend the Start tap on a silent one. */
export function unlockSpeech() {
  if ("speechSynthesis" in window) speechSynthesis.speak(new SpeechSynthesisUtterance(""));
}
