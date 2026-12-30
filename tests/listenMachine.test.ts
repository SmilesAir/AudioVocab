import { describe, expect, it, vi } from "vitest";
import { ListenMachine, SILENCE_LIMIT_MS, type ListenDeps, type Outcome, type RecognizeResult } from "../src/listen/listenMachine";

function setup(script: RecognizeResult[], over: Partial<ListenDeps> = {}) {
  let clock = 0;
  let micOpen = false;
  const log: string[] = [];
  const deps: ListenDeps = {
    recognize: (signal) => {
      micOpen = true;
      log.push("mic");
      return new Promise((resolve) => {
        const close = (r: RecognizeResult) => ((micOpen = false), resolve(r));
        signal.addEventListener("abort", () => close({ kind: "silence" }));
        const next = script.shift();
        clock += 5000;
        if (next) close(next);
      });
    },
    lookup: vi.fn(async (heard: string): Promise<Outcome> => ({
      say: `en:${heard}`,
      message: heard,
      commit: async () => void log.push(`save:${heard}`),
    })),
    forget: vi.fn(async () => {}),
    speak: async (text) => {
      expect(micOpen).toBe(false);
      log.push(`say:${text}`);
    },
    lock: { acquire: vi.fn(), release: vi.fn() },
    sleep: async (ms) => void (clock += ms),
    now: () => clock,
    ...over,
  };
  return { m: new ListenMachine(deps), deps, log };
}
const settle = () => new Promise((r) => setTimeout(r, 20));

describe("ListenMachine", () => {
  it("speaks, then saves, then listens again with the mic closed while speaking", async () => {
    const { m, log } = setup([{ kind: "result", text: "hola" }, { kind: "result", text: "gato" }]);
    m.start();
    await settle();
    expect(log).toEqual(["mic", "say:en:hola", "save:hola", "mic", "say:en:gato", "save:gato", "mic"]);
    expect(m.state.phase).toBe("listening");
  });

  it("says the Spanish, then the English, and drops the English if undone in between", async () => {
    const said: string[] = [];
    let undoing = false;
    const { m } = setup([{ kind: "result", text: "gato" }, { kind: "result", text: "gato" }], {
      lookup: async () => ({ spanish: "el gato", say: "the cat", message: "", commit: async () => void (undoing = true) }),
      speak: async (text, _, lang) => {
        said.push(`${lang}:${text}`);
        if (undoing) m.undo("Removed.");
      },
    });
    m.start();
    await settle();
    expect(said).toEqual(["es:el gato", "en:the cat", "es:el gato"]);
  });

  it("ignores a phrase that is being spoken, or was just saved, and listens again", async () => {
    const spoken = setup([{ kind: "result", text: "hola" }], { speak: (_, signal) => new Promise((r) => signal.addEventListener("abort", () => r())) });
    spoken.m.start();
    await settle();
    expect(spoken.m.state.phase).toBe("speaking");
    await spoken.m.ignore();
    await settle();
    expect(spoken.deps.forget).toHaveBeenCalledOnce();
    expect(spoken.log.filter((l) => l === "mic")).toHaveLength(2);
    expect(spoken.m.state).toEqual({ phase: "listening", heard: "", message: 'Ignored "hola".' });

    const saved = setup([{ kind: "result", text: "hola" }]);
    saved.m.start();
    await settle();
    await saved.m.ignore();
    await saved.m.ignore(); // Nothing left to ignore.
    expect(saved.deps.forget).toHaveBeenCalledOnce();
    expect(saved.m.state.phase).toBe("listening");
  });

  it("ignores words still being heard without touching the entry before them", async () => {
    let sessions = 0;
    const { m, deps } = setup([], {
      recognize: (signal, onInterim) => {
        if (++sessions === 1) onInterim("ho");
        // Chrome can still hand over the words it had when the mic is closed.
        return new Promise((r) => signal.addEventListener("abort", () => r({ kind: "result", text: "hola" })));
      },
    });
    m.start();
    await settle();
    await m.ignore();
    await settle();
    expect(sessions).toBe(2);
    expect(deps.lookup).not.toHaveBeenCalled();
    expect(deps.forget).not.toHaveBeenCalled();
    expect(m.state.phase).toBe("listening");
  });

  it("does not open the mic when ignoring a phrase typed while not listening", async () => {
    const { m, log } = setup([], { lookup: () => new Promise(() => {}) });
    void m.submit("hola");
    await m.ignore();
    await settle();
    expect(m.state.phase).toBe("idle");
    expect(log).not.toContain("mic");
  });

  it("holds the screen lock from start to stop, including while paused", async () => {
    const { m, deps } = setup([]);
    m.start();
    m.pause("hidden");
    expect(m.state.phase).toBe("paused");
    expect(deps.lock.release).not.toHaveBeenCalled();
    m.stop();
    expect(deps.lock.release).toHaveBeenCalledOnce();
  });

  it("survives short silence but pauses after five quiet minutes", async () => {
    const quiet = (n: number) => Array.from({ length: n }, (): RecognizeResult => ({ kind: "silence" }));
    const short = setup(quiet(24)); // Two minutes at five seconds each.
    short.m.start();
    await settle();
    expect(short.m.state.phase).toBe("listening");
    const long = setup(quiet(SILENCE_LIMIT_MS / 5000 + 1));
    long.m.start();
    await settle();
    expect(long.m.state.phase).toBe("paused");
  });

  it("pauses at once when the mic is blocked, and after repeated faults", async () => {
    const blocked = setup([{ kind: "error", fatal: true, message: "blocked" }]);
    blocked.m.start();
    await settle();
    expect(blocked.m.state).toMatchObject({ phase: "paused", message: "blocked" });
    const flaky = setup(Array.from({ length: 5 }, () => ({ kind: "error", fatal: false, message: "network" }) as const));
    flaky.m.start();
    await settle();
    expect(flaky.m.state).toMatchObject({ phase: "paused", message: "network" });
  });

  it("saves but does not speak or reopen the mic when stopped mid-translation", async () => {
    let release!: () => void;
    const log: string[] = [];
    const { m } = setup([{ kind: "result", text: "hola" }], {
      lookup: () =>
        new Promise((r) => {
          release = () => r({ say: "hello", message: "", commit: async () => void log.push("saved") });
        }),
      speak: async () => void log.push("spoke"),
    });
    m.start();
    await settle();
    m.stop();
    release();
    await settle();
    expect(log).toEqual(["saved"]);
    expect(m.state.phase).toBe("idle");
  });

  it("never stays stuck translating, and says where it stopped", async () => {
    const { m } = setup([{ kind: "result", text: "hola" }], {
      lookup: () => new Promise(() => {}),
      step: () => "checking saved words",
      stepLimitMs: 10,
    });
    m.start();
    await new Promise((r) => setTimeout(r, 60));
    expect(m.state.phase).toBe("paused");
    expect(m.state.message).toContain("checking saved words");
  });

  it("pauses when the user has to fix something", async () => {
    const { m } = setup([{ kind: "result", text: "hola" }], {
      lookup: async () => ({ say: "later", message: "Add a key", halt: true, commit: async () => {} }),
    });
    m.start();
    await settle();
    expect(m.state).toMatchObject({ phase: "paused", message: "Add a key" });
  });

  it("accepts typed text while idle and while listening", async () => {
    const { m, log } = setup([]);
    await m.submit("uno");
    expect(m.state.phase).toBe("idle");
    m.start();
    await settle();
    await m.submit("dos");
    await settle();
    expect(log.filter((l) => l.startsWith("save"))).toEqual(["save:uno", "save:dos"]);
    expect(m.state.phase).toBe("listening");
  });
});
