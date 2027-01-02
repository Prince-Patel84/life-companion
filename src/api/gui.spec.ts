import { expect, test } from "@playwright/test";

test.describe("Life Companion GUI", () => {
  test("logged-out state loads cleanly with zero console errors and saves screenshot", async ({ page }, testInfo) => {
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error" && !msg.text().includes("401 (Unauthorized)")) {
        consoleErrors.push(msg.text());
      }
    });
    page.on("pageerror", (err) => consoleErrors.push(err.message));

    await page.route("**/api/me", (route) =>
      route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "unauthorized", message: "Please sign in.", recoverable: true } }),
      }),
    );

    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Life Companion" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Continue with Google" })).toBeVisible();
    await expect(page.locator("#signed-in-view")).toBeHidden();

    // Ensure no horizontal overflow on mobile or desktop.
    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(hasOverflow).toBe(false);
    expect(consoleErrors).toEqual([]);

    await page.screenshot({
      path: `test-results/screenshots/logged-out-${testInfo.project.name}.png`,
      fullPage: true,
    });
  });

  test("logged-in state displays profile card, D1 status, and sign-out button", async ({ page }, testInfo) => {
    await page.route("**/api/me", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          user_id: "google:test-123",
          email: "prince@example.com",
          name: "Prince Patel",
          picture: null,
          d1_ready: true,
        }),
      }),
    );
    let loggedOut = false;
    await page.route("**/auth/logout", (route) => {
      loggedOut = true;
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
    });

    await page.goto("/");
    await expect(page.locator("#signed-in-view")).toBeVisible();
    await page.locator("#account-toggle").click();
    await expect(page.locator("#user-name")).toHaveText("Prince Patel");
    await expect(page.locator("#user-email")).toHaveText("prince@example.com");
    await expect(page.locator("#db-status")).toHaveText("Private cloud database connected.");
    await expect(page.locator("#signed-out-view")).toBeHidden();

    await page.screenshot({
      path: `test-results/screenshots/logged-in-${testInfo.project.name}.png`,
      fullPage: true,
    });

    await page.getByRole("button", { name: "Sign out" }).click();
    await expect.poll(() => loggedOut).toBe(true);
  });

  test("429 quota error triggers calm keyboard fallback and renders Gujarati reply with Activity Trace", async ({
    page,
  }, testInfo) => {
    await page.route("**/api/me", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          user_id: "google:test-123",
          email: "prince@example.com",
          name: "Prince Patel",
          picture: null,
          d1_ready: true,
        }),
      }),
    );
    await page.route("**/api/settings/gemini-key", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ configured: true, source: "byok" }),
      }),
    );
    await page.route("**/api/live/session", (route) =>
      route.fulfill({
        status: 429,
        contentType: "application/json",
        body: JSON.stringify({
          error: {
            code: "quota_exceeded",
            message: "Voice quota reached for now.",
            recoverable: true,
            fallback: "keyboard",
          },
        }),
      }),
    );
    await page.route("**/api/chat", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          reply_text: "બોલો, આજે દિવસ કેવો રહ્યો?",
          fallback_mode: true,
          activity_group: {
            turn_id: "t1",
            summary_label: "Updated 1 thing · 18ms",
            total_duration_ms: 18,
            items: [
              {
                id: "t1_1",
                tool_name: "search_evidence",
                verb: "Searched",
                target: "jivan_vidya_kb",
                summary: "Calm attention note",
                trust_tag: "jivan_vidya",
                timestamp: "D3 · 01:05:01",
                source_url: "https://www.youtube.com/watch?v=example&t=3901",
                duration_ms: 18,
                status: "ok",
              },
            ],
          },
        }),
      }),
    );

    await page.goto("/");
    await expect(page.getByRole("button", { name: "Hold to speak" })).toBeVisible();
    await page.locator("#account-toggle").click();
    await expect(page.locator("#byok-status-badge")).toHaveText("Saved");
    await page.locator("#account-toggle").click();

    // Trigger Hold-to-Speak -> hits 429 -> calmly shows live cooldown timer in top bar.
    await page.locator("#ptt-btn").dispatchEvent("pointerdown");
    await expect(page.locator("#status-banner")).toContainText("Voice quota reached for now");
    await expect(page.locator("#voice-state")).toContainText("Cooldown ·");

    // Send a calm keyboard turn & expand Activity Trace.
    await page.fill("#chat-input", "આજે થોડો થાક લાગ્યો છે.");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.locator("#reply-text")).toHaveText("બોલો, આજે દિવસ કેવો રહ્યો?");
    await page.locator("#trace-toggle").click();
    await expect(page.getByRole("link", { name: "D3 · 01:05:01" })).toBeVisible();

    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(hasOverflow).toBe(false);

    await page.screenshot({
      path: `test-results/screenshots/quota-fallback-${testInfo.project.name}.png`,
      fullPage: true,
    });
  });

  test("full-screen Gemini Live-style voice overlay opens, closes, and saves screenshot", async ({ page }, testInfo) => {
    await page.route("**/api/me", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          user_id: "google:test-123",
          email: "prince@example.com",
          name: "Prince Patel",
          picture: null,
          d1_ready: true,
        }),
      }),
    );
    await page.route("**/api/settings/gemini-key", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ configured: true, source: "byok" }),
      }),
    );

    await page.goto("/");
    await page.getByRole("button", { name: "Open Live voice mode" }).click();
    await expect(page.getByRole("dialog", { name: "Live Voice Mode" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Hold orb to speak" })).toBeVisible();

    await page.screenshot({
      path: `test-results/screenshots/live-overlay-${testInfo.project.name}.png`,
      fullPage: true,
    });

    await page.getByRole("button", { name: "Back to Chat" }).click();
    await expect(page.locator("#live-overlay")).toBeHidden();

    // Starter prompt chip fills & focuses the composer cleanly.
    await page.getByRole("button", { name: "Just listen" }).click();
    await expect(page.locator("#chat-input")).toHaveValue("Just listen for a moment");

    // Escape key closes both Live overlay and Account popover smoothly.
    await page.getByRole("button", { name: "Open Live voice mode" }).click();
    await expect(page.locator("#live-overlay")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#live-overlay")).toBeHidden();

    await page.locator("#account-toggle").click();
    await expect(page.locator("#account-popover")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#account-popover")).toBeHidden();
  });

  test("network drop triggers calm English retry banner without raw stack traces", async ({ page }, testInfo) => {
    let attempts = 0;
    await page.route("**/api/me", (route) => {
      attempts += 1;
      return route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "service_unavailable", message: "Temporarily unavailable", recoverable: true } }),
      });
    });

    await page.goto("/");
    await expect(page.locator("#status-banner")).toContainText("One moment, reconnecting gently...");
    await page.screenshot({
      path: `test-results/screenshots/retry-banner-${testInfo.project.name}.png`,
      fullPage: true,
    });

    await expect(page.locator("#status-banner")).toContainText(
      "Could not check your session right now. Please refresh gently.",
      { timeout: 10_000 },
    );
    expect(attempts).toBe(4); // 1 initial + 3 retries
  });
});
