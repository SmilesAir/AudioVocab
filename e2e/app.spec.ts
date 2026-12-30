import { expect, test, type Page } from "@playwright/test";

const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

/** Stand-ins for the phone's microphone, voice and screen lock, plus both web services. */
async function mockPhone(page: Page) {
  await page.addInitScript(() => {
    const w = window as any;
    w.spoken = [];
    w.locks = { held: 0 };
    w.micWhileSpeaking = false;
    let speaking = false;
    w.SpeechRecognition = w.webkitSpeechRecognition = class extends EventTarget {
      start() {
        if (speaking) w.micWhileSpeaking = true;
        w.mic = this;
      }
      stop() {
        if (w.mic === this) w.mic = null;
        setTimeout(() => this.dispatchEvent(new Event("end")));
      }
      abort() {
        this.stop();
      }
    };
    w.sayIntoMic = (text: string) => {
      const result = Object.assign([{ transcript: text }], { isFinal: true });
      w.mic.dispatchEvent(Object.assign(new Event("result"), { results: [result] }));
    };
    Object.defineProperty(window, "speechSynthesis", {
      value: {
        getVoices: () => [],
        cancel() {},
        speak(u: SpeechSynthesisUtterance) {
          if (!u.text) return;
          speaking = true;
          w.spoken.push(`${u.lang}:${u.text}`);
          setTimeout(() => {
            speaking = false;
            u.onend?.(new Event("end") as SpeechSynthesisEvent);
          }, 50);
        },
      },
    });
    Object.defineProperty(navigator, "wakeLock", {
      value: {
        async request() {
          w.locks.held++;
          const s: any = new EventTarget();
          s.released = false;
          s.release = async () => {
            if (s.released) return;
            s.released = true;
            w.locks.held--;
            s.dispatchEvent(new Event("release"));
          };
          return s;
        },
      },
    });
  });
  const calls: any[] = [];
  await page.route("https://api.anthropic.com/**", async (route) => {
    if (route.request().method() === "OPTIONS") {
      return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" } });
    }
    const body = route.request().postDataJSON();
    calls.push(body);
    const translation = {
      understood: true, spanish: "la mariposa", english: "the butterfly",
      example_es: "La mariposa es azul.", example_en: "The butterfly is blue.", image_query: "butterfly",
    };
    await route.fulfill({
      headers: { "access-control-allow-origin": "*" },
      json: {
        id: "msg_1", type: "message", role: "assistant", model: body.model, stop_reason: "end_turn", stop_sequence: null,
        content: [{ type: "thinking", thinking: "", signature: "x" }, { type: "text", text: JSON.stringify(translation) }],
        usage: { input_tokens: 500, output_tokens: 300 },
      },
    });
  });
  await page.route("https://commons.wikimedia.org/**", (route) =>
    route.fulfill({
      headers: { "access-control-allow-origin": "*" },
      json: { query: { pages: [{ index: 1, imageinfo: [{ thumburl: "https://upload.wikimedia.org/1.png", descriptionurl: "https://commons.wikimedia.org/wiki/File:1.png", extmetadata: { Artist: { value: "<a href=\"//x\">Ana</a>" }, LicenseShortName: { value: "CC BY 4.0" } } }] }] } },
    }),
  );
  await page.route("https://upload.wikimedia.org/**", (route) =>
    route.fulfill({ body: PIXEL, contentType: "image/png", headers: { "access-control-allow-origin": "*" } }),
  );
  return calls;
}

async function addKeys(page: Page) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByLabel("Claude API key").fill(" sk-ant-api03-test\u200b ");
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText("Settings saved.")).toBeVisible();
  await expect(page.getByText("The key works.")).toBeVisible();
  await expect(page.getByLabel("Claude API key")).toHaveValue("sk-ant-api03-test");
}

test.describe("with mocks", () => {
  test.use({ serviceWorkers: "block" });

  test("the Medellín accent reaches the microphone and Claude", async ({ page }) => {
    const calls = await mockPhone(page);
    await page.goto("/");
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByLabel("Spanish accent").selectOption({ label: "Colombia (Medellín)" });
    await addKeys(page);
    await page.getByRole("button", { name: "Listen", exact: true }).click();
    await page.getByRole("button", { name: "Start listening" }).click();
    await page.waitForFunction(() => (window as any).mic?.lang === "es-CO");
    await page.evaluate(() => (window as any).sayIntoMic("la mariposa"));
    await expect(page.getByText("la mariposa = the butterfly")).toBeVisible();
    expect(calls[0].system).toContain("Medellín");
    await page.waitForFunction(() => (window as any).spoken.length === 2);
    expect(await page.evaluate(() => (window as any).spoken)).toEqual(["es-CO:la mariposa", "en-US:the butterfly"]);
  });

  test("add a phrase by voice, practice both cards, keep progress after reload", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const calls = await mockPhone(page);
    await page.goto("/");
    await addKeys(page);
    await page.getByRole("button", { name: "Listen", exact: true }).click();
    await page.getByRole("button", { name: "Start listening" }).click();
    await page.waitForFunction(() => (window as any).mic && (window as any).locks.held === 1);
    await page.evaluate(() => (window as any).sayIntoMic("la mariposa"));
    await expect(page.getByText("la mariposa = the butterfly")).toBeVisible();
    await page.waitForFunction(() => (window as any).mic); // Listening again by itself.
    expect(await page.evaluate(() => [(window as any).spoken, (window as any).micWhileSpeaking])).toEqual([["es-MX:la mariposa", "en-US:the butterfly"], false]);
    expect(calls[0]).toMatchObject({ model: "claude-haiku-5-5", output_config: { effort: "low", format: { type: "json_schema" } } });
    await expect(page.locator(".words img")).toBeVisible();
    await page.screenshot({ path: "test-results/listen.png" });
    await page.getByRole("button", { name: "Stop" }).click();
    expect(await page.evaluate(() => (window as any).locks.held)).toBe(0);

    await page.getByRole("button", { name: "Practice" }).click();
    for (const dir of ["es-en", "en-es"]) {
      const card = page.locator(`.card[data-dir="${dir}"]`);
      await expect(card.locator("figure img")).toBeVisible(); // Picture on the front.
      await expect(card.getByText(dir === "es-en" ? "the butterfly" : "la mariposa", { exact: true })).toHaveCount(0);
      await page.getByRole("button", { name: "Show answer" }).click();
      await expect(card.locator("figure img")).toBeVisible(); // And on the back.
      await expect(card.getByText("La mariposa es azul.")).toBeVisible();
      await page.screenshot({ path: `test-results/${dir}.png` });
      await page.getByRole("button", { name: /^Easy/ }).click();
    }
    await expect(page.getByText("You're done for now.")).toBeVisible();
    await page.reload();
    await page.getByRole("button", { name: "Practice" }).click();
    await expect(page.getByText("You're done for now.")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("without a key, the phrase is kept and listening pauses", async ({ page }) => {
    await mockPhone(page);
    await page.goto("/");
    await page.getByRole("button", { name: "Start listening" }).click();
    await page.waitForFunction(() => (window as any).mic);
    await page.evaluate(() => (window as any).sayIntoMic("la mariposa"));
    await expect(page.getByRole("button", { name: "Tap to resume" })).toBeVisible();
    await expect(page.getByText("Waiting to translate")).toBeVisible();
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("button", { name: "Show log" }).click();
    await expect(page.locator("pre")).toContainText('heard "la mariposa"');
    await addKeys(page); // Saving a key finishes the waiting phrase.
    await page.getByRole("button", { name: "Words" }).click();
    await expect(page.getByText("the butterfly")).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem("audiovocab-log"))).not.toContain("sk-ant");
  });

  test("Undo removes the word from the list and the panel", async ({ page }) => {
    await mockPhone(page);
    await page.goto("/");
    await addKeys(page);
    await page.getByRole("button", { name: "Listen", exact: true }).click();
    await page.getByLabel("Type a Spanish phrase").fill("mariposa");
    await page.getByRole("button", { name: "Add" }).click();
    await expect(page.locator(".words img")).toBeVisible();
    await page.getByRole("button", { name: "Undo la mariposa" }).click();
    await expect(page.locator(".words li")).toHaveCount(0);
    await expect(page.locator(".stage")).toContainText('Removed "la mariposa".');
    await expect(page.getByText("the butterfly")).toHaveCount(0);
  });

  test("Ignore last removes the entry and keeps listening", async ({ page }) => {
    await mockPhone(page);
    await page.goto("/");
    await addKeys(page);
    await page.getByRole("button", { name: "Listen", exact: true }).click();
    await page.getByRole("button", { name: "Start listening" }).click();
    const ignore = page.getByRole("button", { name: "Ignore last" });
    await expect(ignore).toBeDisabled();
    await page.waitForFunction(() => (window as any).mic);
    await page.evaluate(() => (window as any).sayIntoMic("la mariposa"));
    await expect(page.locator(".words img")).toBeVisible();
    await expect(page.locator(".phase")).toHaveText("Listening for Spanish");
    await page.screenshot({ path: "test-results/ignore.png" });
    await ignore.click();
    await expect(page.locator(".words li")).toHaveCount(0);
    await expect(page.locator(".stage")).toContainText('Ignored "la mariposa".');
    await page.waitForFunction(() => (window as any).mic);
    await page.evaluate(() => (window as any).sayIntoMic("la mariposa")); // Still works afterwards.
    await expect(page.locator(".words li")).toHaveCount(1);
  });

  test("Undo while translating keeps the word from being announced", async ({ page }) => {
    await mockPhone(page);
    let answer!: () => void;
    const held = new Promise<void>((r) => (answer = r));
    await page.goto("/");
    await addKeys(page);
    await page.route("https://api.anthropic.com/**", async (route) => {
      await held;
      await route.fallback();
    });
    await page.getByRole("button", { name: "Listen", exact: true }).click();
    await page.getByRole("button", { name: "Start listening" }).click();
    await page.waitForFunction(() => (window as any).mic);
    await page.evaluate(() => (window as any).sayIntoMic("la mariposa"));
    await page.getByRole("button", { name: "Undo la mariposa" }).click();
    await expect(page.locator(".stage")).toContainText('Removed "la mariposa".');
    answer();
    await expect(page.locator(".phase")).toHaveText("Listening for Spanish");
    await expect(page.locator(".stage")).toContainText('Removed "la mariposa".');
    await expect(page.locator(".words li")).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).spoken)).toEqual([]);
  });

  test("Undo says so when the database stalls", async ({ page }) => {
    await mockPhone(page);
    await page.goto("/");
    await page.getByLabel("Type a Spanish phrase").fill("gato");
    await page.getByRole("button", { name: "Add" }).click();
    await expect(page.locator(".phase")).toHaveText("Ready");
    await expect(page.locator(".words li")).toHaveCount(1);
    // Hold a write lock from a second connection, so the delete has to wait.
    await page.evaluate(
      () =>
        new Promise<void>((locked) => {
          indexedDB.open("audiovocab").onsuccess = (e) => {
            const db = (e.target as IDBOpenDBRequest).result;
            const store = db.transaction("phrases", "readwrite").objectStore("phrases");
            const hold = () => {
              locked();
              if (!(window as any).unlock) store.count().onsuccess = hold;
            };
            hold();
          };
        }),
    );
    await page.getByRole("button", { name: "Undo gato" }).click();
    await expect(page.getByRole("alert")).toContainText('Still trying to remove "gato"');
    await page.evaluate(() => ((window as any).unlock = true));
    await expect(page.locator(".stage")).toContainText('Removed "gato".');
    await expect(page.getByRole("alert")).toHaveCount(0);
  });

  test("a hidden copy leaves the database alone until it is shown again", async ({ page, context }) => {
    await mockPhone(page);
    await page.goto("/");
    await addKeys(page);
    const other = await context.newPage();
    await mockPhone(other);
    // Counted from before the app loads, because Dexie may keep its own reference.
    await other.addInitScript(() => {
      (window as any).whileHidden = 0;
      const real = IDBTransaction.prototype.objectStore;
      IDBTransaction.prototype.objectStore = function (name) {
        if (document.visibilityState === "hidden") (window as any).whileHidden++;
        return real.call(this, name);
      };
    });
    let answer!: () => void;
    const held = new Promise<void>((r) => (answer = r));
    await other.route("https://api.anthropic.com/**", async (route) => {
      await held;
      await route.fallback();
    });
    await other.goto("/");
    await other.getByLabel("Type a Spanish phrase").fill("mariposa");
    const asked = other.waitForRequest("https://api.anthropic.com/**");
    await other.getByRole("button", { name: "Add" }).click();
    await asked;
    const show = (state: string) =>
      other.evaluate((s) => {
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => s });
        document.dispatchEvent(new Event("visibilitychange"));
      }, state);
    await show("hidden");
    const answered = other.waitForResponse((r) => r.url().includes("api.anthropic.com") && r.request().method() === "POST");
    answer();
    await answered;
    // The copy on screen changes the list, which the hidden one would normally reload.
    await page.getByRole("button", { name: "Listen", exact: true }).click();
    await page.getByLabel("Type a Spanish phrase").fill("la mariposa");
    await page.getByRole("button", { name: "Add" }).click();
    await expect(page.locator(".words")).toContainText("the butterfly");
    await other.waitForTimeout(1000);
    expect(await other.evaluate(() => (window as any).whileHidden)).toBe(0);
    await show("visible");
    await expect(other.locator(".words")).toContainText("the butterfly");
    await expect(other.getByText("Waiting to translate")).toHaveCount(0);
  });

  test("says when another open copy is blocking the database", async ({ page, context }) => {
    await mockPhone(page);
    await page.goto("/");
    await page.getByLabel("Type a Spanish phrase").fill("gato");
    await page.getByRole("button", { name: "Add" }).click();
    await expect(page.locator(".words li")).toHaveCount(1);
    const other = await context.newPage();
    await mockPhone(other);
    await other.goto("/");
    await expect(other.locator(".words li")).toHaveCount(1);
    await other.evaluate(
      () =>
        new Promise<void>((locked) => {
          indexedDB.open("audiovocab").onsuccess = (e) => {
            const store = (e.target as IDBOpenDBRequest).result.transaction("phrases", "readwrite").objectStore("phrases");
            const hold = () => {
              locked();
              store.count().onsuccess = hold;
            };
            hold();
          };
        }),
    );
    await page.getByRole("button", { name: "Undo gato" }).click();
    await expect(page.getByText("AudioVocab is also open in another tab.")).toBeVisible();
    await other.close(); // Closing the other copy frees the database.
    await expect(page.locator(".words li")).toHaveCount(0);
    await expect(page.getByRole("alert")).toHaveCount(0);
  });

  test("the word list stays on screen when switching tabs", async ({ page }) => {
    await mockPhone(page);
    await page.goto("/");
    await page.getByLabel("Type a Spanish phrase").fill("gato");
    await page.getByRole("button", { name: "Add" }).click();
    await expect(page.locator(".words li")).toHaveCount(1);
    await page.getByRole("button", { name: "Practice" }).click();
    await expect(page.getByRole("heading", { name: "Practice" })).toBeVisible();
    // Count at once, before the database can have answered.
    const atOnce = await page.evaluate(async () => {
      [...document.querySelectorAll<HTMLButtonElement>("nav button")].find((b) => b.textContent === "Listen")!.click();
      await Promise.resolve();
      return [document.querySelector("h1")?.textContent, document.querySelectorAll(".words li").length];
    });
    expect(atOnce).toEqual(["Listen", 1]);
  });

  test("edit a word, change its picture, then back up and restore", async ({ page }) => {
    await mockPhone(page);
    page.on("dialog", (d) => d.accept());
    await page.goto("/");
    await addKeys(page);
    await page.getByRole("button", { name: "Listen", exact: true }).click();
    await page.getByLabel("Type a Spanish phrase").fill("mariposa");
    await page.getByRole("button", { name: "Add" }).click();
    await expect(page.locator(".words img")).toBeVisible();
    await page.getByRole("button", { name: "Words" }).click();
    await page.locator(".word").click();
    await page.getByLabel("English", { exact: true }).fill("butterfly");
    await page.getByRole("button", { name: "Remove picture" }).click();
    await page.getByRole("button", { name: "Find pictures" }).click();
    await page.getByRole("button", { name: "Use photo by Ana" }).click();
    await page.screenshot({ path: "test-results/editor.png" });
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.locator(".word")).toContainText("butterfly");

    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.screenshot({ path: "test-results/settings.png", fullPage: true });
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export backup" }).click()]);
    const file = await download.path();
    await page.getByRole("button", { name: "Words" }).click();
    await page.locator(".word").click();
    await page.getByRole("button", { name: "Delete" }).click();
    await expect(page.getByText("Words you add will appear here.")).toBeVisible();
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByLabel("Import backup").setInputFiles(file);
    await expect(page.getByText("Restored 1 phrase.")).toBeVisible();
    await page.getByRole("button", { name: "Words" }).click();
    await expect(page.locator(".word")).toContainText("butterfly");
  });
});

test("opens offline after the first visit", async ({ page, context }) => {
  await page.goto("/");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole("button", { name: "Start listening" })).toBeVisible();
});
