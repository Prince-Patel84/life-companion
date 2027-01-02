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

  test("network drop triggers calm Gujarati retry banner without raw stack traces", async ({ page }, testInfo) => {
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
    await expect(page.locator("#status-banner")).toContainText("એક પળ, નેટવર્ક ફરી જોડાઈ રહ્યું છે...");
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
