export type RecognizeResult =
  | { kind: "result"; text: string }
  | { kind: "silence" }
  | { kind: "error"; fatal: boolean; message: string };

export type Phase = "idle" | "listening" | "translating" | "speaking" | "paused";

/** What a phrase turned into. `spanish` then `say` are spoken, then `commit` saves it. */
export interface Outcome {
  /** Repeated first, to confirm what was understood. */
  spanish?: string;
  say: string;
  message: string;
  /** Listening should pause until the user fixes something. */
  halt?: boolean;
  commit(): Promise<void>;
}

export interface ListenState {
  phase: Phase;
  heard: string;
  message: string;
}

export interface ListenDeps {
  recognize(signal: AbortSignal, onInterim: (text: string) => void): Promise<RecognizeResult>;
  lookup(heard: string): Promise<Outcome>;
  /** Remove what the latest lookup added. Words that were already saved stay. */
  forget(): Promise<void>;
  speak(text: string, signal: AbortSignal, lang: "es" | "en"): Promise<void>;
  lock: { acquire(): void; release(): void };
  sleep(ms: number): Promise<void>;
  now(): number;
  /** The step in progress, for the message when something gets stuck. */
  step?(): string;
  stepLimitMs?: number;
}

export const SILENCE_LIMIT_MS = 5 * 60_000;
export const STEP_LIMIT_MS = 20_000;
const MAX_FAILURES = 5;
const QUICK_MS = 1000;

/**
 * The hands-free loop: listen, translate, speak, save, listen again.
 * Each start/stop/pause begins a new run number; work from an older run may
 * still save its phrase, but can no longer change the screen, mic or voice.
 */
export class ListenMachine {
  state: ListenState = { phase: "idle", heard: "", message: "" };
  private run = 0;
  private abort = new AbortController();
  private mic: AbortController | null = null;
  private typed: string[] = [];
  private undone = false;
  /** Words are arriving that have not been looked up yet. */
  private hearing = false;
  private discard = false;
  /** Where to return after a phrase typed while not listening. */
  private rest: Phase | null = null;
  private listeners = new Set<() => void>();

  constructor(private deps: ListenDeps) {}

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  getState = () => this.state;

  private get active() {
    return !["idle", "paused"].includes(this.state.phase);
  }

  private set(patch: Partial<ListenState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn());
  }

  private newRun(): number {
    this.abort.abort();
    this.mic?.abort();
    this.abort = new AbortController();
    return ++this.run;
  }

  /** Start, or resume after a pause. */
  start() {
    if (this.active) return;
    const id = this.newRun();
    this.rest = null;
    this.deps.lock.acquire();
    this.set({ phase: "listening", heard: "", message: "" });
    void this.loop(id);
  }

  stop() {
    this.newRun();
    this.typed = [];
    this.deps.lock.release();
    this.set({ phase: "idle", heard: "", message: "" });
  }

  /** The screen lock stays held: only Stop lets the screen turn off. */
  pause(message: string) {
    if (!this.active) return;
    this.newRun();
    this.set({ phase: "paused", message });
  }

  /** Drop the phrase on screen, whether heard, translating, speaking or saved, and listen again. */
  async ignore() {
    const { heard, phase } = this.state;
    if (!this.active || !heard) return;
    const message = `Ignored "${heard}".`;
    if (this.hearing) {
      // Not saved yet: only this microphone session has to go.
      this.hearing = false;
      this.discard = true;
      this.mic?.abort();
      this.set({ heard: "", message });
      return;
    }
    if (phase === "listening") this.set({ heard: "", message });
    else {
      const id = this.newRun();
      this.set({ phase: this.rest ?? "listening", heard: "", message });
      if (this.rest) {
        const next = this.typed.shift();
        if (next) void this.submit(next);
      } else {
        // Let the speaker's last sound fade before the mic opens.
        void this.deps.sleep(250).then(() => this.loop(id));
      }
    }
    try {
      await this.limit(this.deps.forget());
    } catch {
      this.set({ message: `Couldn't remove "${heard}". Try Undo in the list below.` });
    }
  }

  /** The phrase on screen was undone: clear it, and don't announce it if it is still being translated. */
  undo(message: string) {
    this.undone = true;
    this.set({ heard: "", message });
  }

  /** Typed input follows the same path as speech. */
  async submit(text: string) {
    text = text.trim();
    if (!text) return;
    if (this.active) {
      this.typed.push(text);
      this.mic?.abort();
      return;
    }
    const before = this.state.phase;
    const id = this.newRun();
    this.rest = before;
    await this.handle(text, id);
    while (this.run === id && this.typed.length) await this.handle(this.typed.shift()!, id);
    if (this.run === id) this.set({ phase: before });
  }

  private async loop(id: number) {
    let quietSince = this.deps.now();
    let failures = 0;
    let quiet = 0;

    while (this.run === id) {
      const typed = this.typed.shift();
      let text = typed;
      if (!text) {
        this.set({ phase: "listening" });
        const began = this.deps.now();
        this.hearing = this.discard = false;
        const mic = (this.mic = new AbortController());
        const r = await this.deps.recognize(mic.signal, (heard) => {
          if (this.run !== id || this.discard) return;
          this.hearing = true;
          this.set({ heard });
        });
        if (this.mic === mic) this.mic = null;
        if (this.run !== id) return;
        this.hearing = false;
        if (this.discard) quietSince = this.deps.now();
        if (this.discard || this.typed.length) continue;

        if (r.kind === "result") text = r.text;
        else {
          if (r.kind === "error" && r.fatal) return this.pause(r.message);
          // A session that ends at once is a fault, not a quiet speaker.
          const fault = r.kind === "error" || this.deps.now() - began < QUICK_MS;
          failures = fault ? failures + 1 : 0;
          if (failures >= MAX_FAILURES) {
            return this.pause(r.kind === "error" ? r.message : "The microphone keeps stopping.");
          }
          if (this.deps.now() - quietSince >= SILENCE_LIMIT_MS) {
            return this.pause("Paused after 5 quiet minutes.");
          }
          await this.deps.sleep(Math.min(250 * 2 ** (fault ? failures : quiet++), fault ? 4000 : 1000));
          continue;
        }
      }

      const halt = await this.handle(text, id);
      if (this.run !== id) return;
      if (halt) return this.pause(this.state.message);
      failures = quiet = 0;
      // Let the speaker's last sound fade before the mic opens.
      await this.deps.sleep(250);
      quietSince = this.deps.now();
    }
  }

  /** No single step may hold up listening, whatever the reason. */
  private limit<T>(work: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout>;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`stuck at "${this.deps.step?.() ?? "unknown step"}"`)),
        this.deps.stepLimitMs ?? STEP_LIMIT_MS,
      );
    });
    return Promise.race([work, late]).finally(() => clearTimeout(timer));
  }

  private async handle(heard: string, id: number): Promise<boolean> {
    const { signal } = this.abort;
    this.undone = false;
    this.set({ phase: "translating", heard, message: "" });
    try {
      const outcome = await this.limit(this.deps.lookup(heard));
      if (this.run === id && this.undone) {
        await this.limit(outcome.commit());
        return false;
      }
      if (this.run === id) {
        this.set({ phase: "speaking", message: outcome.message });
        if (outcome.spanish) await this.deps.speak(outcome.spanish, signal, "es");
        if (this.run === id && !this.undone) await this.deps.speak(outcome.say, signal, "en");
      }
      // Saved even if Stop was tapped: the user did say it.
      await this.limit(outcome.commit());
      return outcome.halt ?? false;
    } catch (e) {
      if (this.run === id) {
        this.set({ message: `Couldn't finish that phrase: ${e instanceof Error ? e.message : String(e)}` });
      }
      return true;
    }
  }
}
