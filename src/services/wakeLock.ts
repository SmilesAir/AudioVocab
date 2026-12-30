type LockApi = { request(type: "screen"): Promise<WakeLockSentinel> };

/** Keeps the screen on from acquire() to release(), across trips to other apps. */
export class ScreenLock {
  private wanted = false;
  private sentinel: WakeLockSentinel | null = null;
  private requesting = false;

  constructor(
    private onProblem: (message: string | null) => void,
    private api: LockApi | undefined = (navigator as { wakeLock?: LockApi }).wakeLock,
    private doc: Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener"> = document,
  ) {}

  acquire() {
    if (!this.wanted) {
      this.wanted = true;
      this.doc.addEventListener("visibilitychange", this.refresh);
    }
    void this.refresh();
  }

  release() {
    this.wanted = false;
    this.doc.removeEventListener("visibilitychange", this.refresh);
    void this.sentinel?.release();
    this.sentinel = null;
    this.onProblem(null);
  }

  private refresh = async () => {
    // Android drops the lock whenever the app is hidden; ask again once visible.
    if (!this.wanted || this.requesting || this.doc.visibilityState !== "visible") return;
    if (this.sentinel && !this.sentinel.released) return;
    if (!this.api) return this.onProblem("This browser can't keep the screen on.");
    this.requesting = true;
    try {
      const s = await this.api.request("screen");
      if (!this.wanted) return void s.release(); // Stop was tapped meanwhile.
      this.sentinel = s;
      s.addEventListener("release", () => {
        if (this.sentinel === s) this.sentinel = null;
        void this.refresh();
      });
      this.onProblem(null);
    } catch {
      if (this.wanted) this.onProblem("The phone may turn the screen off. Battery saver can cause this.");
    } finally {
      this.requesting = false;
    }
  };
}
