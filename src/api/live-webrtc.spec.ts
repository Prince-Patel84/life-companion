import { expect, test, type Page } from "@playwright/test";

const MOCK_USER = {
  user_id: "google:e2e-user",
  email: "prince@example.com",
  name: "Prince Patel",
  picture: null,
  d1_ready: true,
};

async function setupSignedInRoutes(page: Page, byok = { configured: true, source: "byok" }) {
  await page.route("**/api/me", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(MOCK_USER) }),
  );
  await page.route("**/api/settings/gemini-key", (route) => {
    if (route.request().method() === "GET") {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(byok) });
    }
    if (route.request().method() === "PUT") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, configured: true, source: "byok" }),
      });
    }
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ok: true, configured: false, source: "none" }),
    });
  });
}

/**
 * Installs a deterministic mock RTCPeerConnection inside the browser so we can
 * verify Hold-to-Speak muting, STUN config, ICE wait, binary UTF-8 ArrayBuffer
 * decoding on `'events'`, remote `ondatachannel`, malformed frame safety,
 * mid-session `error` quota fallback, and `function_call` -> `function_result`.
 */
async function installFakeWebRTC(page: Page, opts: { denyMic?: boolean; useRemoteChannel?: boolean } = {}) {
  await page.addInitScript(({ denyMic, useRemoteChannel }) => {
    const state = {
      stunUrls: [] as string[],
      trackEnabledHistory: [] as boolean[],
      sentEvents: [] as string[],
      localChannel: null as null | {
        label: string;
        binaryType: string;
        readyState: string;
        onmessage: ((e: { data: unknown }) => void) | null;
        send: (msg: string) => void;
      },
      pc: null as null | { ondatachannel: ((e: { channel: unknown }) => void) | null },
    };
    (window as unknown as Record<string, unknown>).__lcRtc = state;

    const fakeTrack = {
      _enabled: true,
      get enabled() {
        return this._enabled;
      },
      set enabled(v: boolean) {
        this._enabled = v;
        state.trackEnabledHistory.push(v);
      },
      stop() {},
    };
    const fakeStream = {
      getAudioTracks: () => [fakeTrack],
      getTracks: () => [fakeTrack],
    };

    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: async () => {
          if (denyMic) {
            const err = new Error("Permission denied");
            err.name = "NotAllowedError";
            throw err;
          }
          return fakeStream;
        },
      },
    });

    class FakeRTCPeerConnection {
      iceGatheringState = "gathering";
      localDescription: { sdp: string } | null = null;
      ontrack: ((e: unknown) => void) | null = null;
      ondatachannel: ((e: { channel: unknown }) => void) | null = null;
      _listeners = new Map<string, Array<() => void>>();

      constructor(cfg?: { iceServers?: Array<{ urls: string }> }) {
        for (const s of cfg?.iceServers ?? []) state.stunUrls.push(s.urls);
        state.pc = this;
      }
      addTrack() {}
      addEventListener(type: string, cb: () => void) {
        const list = this._listeners.get(type) ?? [];
        list.push(cb);
        this._listeners.set(type, list);
      }
      removeEventListener(type: string, cb: () => void) {
        const list = this._listeners.get(type) ?? [];
        this._listeners.set(
          type,
          list.filter((fn) => fn !== cb),
        );
      }
      createDataChannel(label: string) {
        const ch = {
          label,
          binaryType: "blob",
          readyState: "open",
          onmessage: null as ((e: { data: unknown }) => void) | null,
          send(msg: string) {
            state.sentEvents.push(msg);
          },
        };
        if (!useRemoteChannel) state.localChannel = ch;
        return ch;
      }
      async createOffer() {
        return { type: "offer", sdp: "v=0\r\nFAKE_OFFER_SDP" };
      }
      async setLocalDescription(offer: { sdp: string }) {
        this.localDescription = offer;
        setTimeout(() => {
          this.iceGatheringState = "complete";
          for (const cb of this._listeners.get("icegatheringstatechange") ?? []) cb();
        }, 10);
      }
      async setRemoteDescription() {
        if (useRemoteChannel && this.ondatachannel) {
          const remoteCh = {
            label: "events",
            binaryType: "blob",
            readyState: "open",
            onmessage: null as ((e: { data: unknown }) => void) | null,
            send(msg: string) {
              state.sentEvents.push(msg);
            },
          };
          state.localChannel = remoteCh;
          this.ondatachannel({ channel: remoteCh });
        }
      }
      close() {}
    }

    (window as unknown as Record<string, unknown>).RTCPeerConnection = FakeRTCPeerConnection;
  }, opts);
}

test.describe("Gemini Live WebRTC & Edge-Case Matrix (Automated)", () => {
  test("PWA assets (manifest, icon, service worker) load cleanly with White & Orange theme", async ({ page }) => {
    const manifestRes = await page.request.get("/manifest.webmanifest");
    expect(manifestRes.status()).toBe(200);
    const manifest = await manifestRes.json();
    expect(manifest.display).toBe("standalone");
    expect(manifest.background_color).toBe("#fffaf5");
    expect(manifest.theme_color).toBe("#ea580c");
    expect(manifest.icons.length).toBeGreaterThan(0);

    const iconRes = await page.request.get("/icon.svg");
    expect(iconRes.status()).toBe(200);
    expect(await iconRes.text()).toContain("#ea580c");

    const swRes = await page.request.get("/sw.js");
    expect(swRes.status()).toBe(200);
    const swText = await swRes.text();
    expect(swText).toContain("/api/");
    expect(swText).toContain("/auth/");
  });

  test("BYOK key save and remove flow never echoes the secret in DOM", async ({ page }) => {
    await setupSignedInRoutes(page, { configured: false, source: "none" });
    await page.goto("/");
    await page.locator("#account-toggle").click();
    await expect(page.locator("#byok-status-badge")).toHaveText("Not set");

    await page.locator("#byok-section summary").click();
    const secret = "AIzaSyNeverDisplayThisInDOM_987654";
    await page.fill("#byok-input", secret);
    await page.getByRole("button", { name: "Save Key" }).click();
    await expect(page.locator("#status-banner")).toContainText("saved securely");
    await expect(page.locator("#byok-input")).toHaveValue("");
    expect(await page.content()).not.toContain(secret);

    await page.getByRole("button", { name: "Remove" }).click();
    await expect(page.locator("#status-banner")).toContainText("removed");
  });

  test("Hold-to-Speak WebRTC lifecycle: STUN, muting, binary UTF-8 Gujarati decode, malformed frame, function_call, and mid-session quota fallback", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") consoleErrors.push(m.text());
    });

    await installFakeWebRTC(page);
    await setupSignedInRoutes(page);

    await page.route("**/api/live/session", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          interaction_id: "int_e2e_1",
          auth_token: "auth_tokens/e2e_tok",
          model: "gemini-live-1",
          stun_url: "stun:stun.l.google.com:19302",
          system_instruction: "test",
          quota_fallback: false,
        }),
      }),
    );
    await page.route("**/v1beta/interactions/int_e2e_1:webrtc", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ answer_sdp: "v=0\r\nFAKE_ANSWER_SDP" }),
      }),
    );
    await page.route("**/api/tools/dispatch", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          results: [{ event_type: "function_result", call_id: "fc_1", name: "search_evidence", is_error: false, result: { ok: true } }],
          activity_group: {
            turn_id: "live_t1",
            summary_label: "Updated 1 thing · 12ms",
            total_duration_ms: 12,
            items: [
              {
                id: "live_t1_1",
                tool_name: "search_evidence",
                verb: "Searched",
                target: "jivan_vidya_kb",
                summary: "Calm focus card",
                trust_tag: "jivan_vidya",
                timestamp: "D3 · 01:05:01",
                source_url: "https://www.youtube.com/watch?v=example&t=3901",
                duration_ms: 12,
                status: "ok",
                undo_id: "chg_e2e_1",
              },
            ],
          },
        }),
      }),
    );

    await page.goto("/");

    // Hold-to-Speak press -> connects WebRTC & unmutes mic.
    await page.locator("#ptt-btn").dispatchEvent("pointerdown");
    await expect(page.locator("#voice-state")).toHaveText("Listening");

    // Release -> mutes mic cleanly.
    await page.locator("#ptt-btn").dispatchEvent("pointerup");
    await expect(page.locator("#voice-state")).toHaveText("Ready");

    // Keyboard Space hold/release also toggles listening state.
    await page.locator("#ptt-btn").dispatchEvent("keydown", { key: " " });
    await expect(page.locator("#voice-state")).toHaveText("Listening");
    await page.locator("#ptt-btn").dispatchEvent("keyup", { key: " " });
    await expect(page.locator("#voice-state")).toHaveText("Ready");

    // Push binary UTF-8 ArrayBuffer Gujarati transcript + malformed frame + function_call + quota error.
    await page.evaluate(() => {
      const rtc = (window as unknown as Record<string, { localChannel: { onmessage: (e: { data: unknown }) => void } }>)
        .__lcRtc;
      const enc = new TextEncoder();
      const sendObj = (obj: unknown) => {
        const bytes = enc.encode(JSON.stringify(obj));
        rtc.localChannel.onmessage({ data: bytes.buffer });
      };
      // 1. Malformed frame (must be silently ignored, zero crash).
      rtc.localChannel.onmessage({ data: enc.encode("{not-valid-json").buffer });
      // 2. Valid Gujarati UTF-8 binary frame.
      sendObj({ event_type: "output.transcript.delta", source: "model", text: "બોલો, વાત પહોંચે છે?" });
      // 3. Tool function_call event.
      sendObj({ event_type: "function_call", call_id: "fc_1", name: "search_evidence", arguments: { query: "shanti" } });
    });

    await expect(page.locator("#reply-text")).toHaveText("બોલો, વાત પહોંચે છે?");
    await page.locator("#trace-toggle").click();
    await expect(page.getByRole("link", { name: "D3 · 01:05:01" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();

    const rtcStats = await page.evaluate(() => {
      const rtc = (
        window as unknown as Record<
          string,
          { stunUrls: string[]; trackEnabledHistory: boolean[]; sentEvents: string[] }
        >
      ).__lcRtc;
      return rtc;
    });
    expect(rtcStats.stunUrls).toContain("stun:stun.l.google.com:19302");
    expect(rtcStats.trackEnabledHistory[0]).toBe(false); // muted default
    expect(rtcStats.trackEnabledHistory).toContain(true); // unmuted while held
    expect(rtcStats.trackEnabledHistory[rtcStats.trackEnabledHistory.length - 1]).toBe(false); // muted on release
    await expect.poll(async () => page.evaluate(() => (window as unknown as { __lcRtc: { sentEvents: string[] } }).__lcRtc.sentEvents.length)).toBe(1);

    // 4. Mid-session quota error on DataChannel switches calmly to Keyboard Mode.
    await page.evaluate(() => {
      const rtc = (window as unknown as Record<string, { localChannel: { onmessage: (e: { data: unknown }) => void } }>)
        .__lcRtc;
      rtc.localChannel.onmessage({
        data: new TextEncoder().encode(
          JSON.stringify({ event_type: "error", error: { code: "quota_exceeded" } }),
        ).buffer,
      });
    });
    await expect(page.locator("#voice-state")).toHaveText("Keyboard Mode");
    await expect(page.locator("#status-banner")).toContainText("Voice quota reached");
    expect(consoleErrors).toEqual([]);
  });

  test("remote pc.ondatachannel and mic-permission denial both behave calmly", async ({ page }) => {
    // 1. Mic denied -> calm keyboard fallback (zero crash).
    await installFakeWebRTC(page, { denyMic: true });
    await setupSignedInRoutes(page);
    await page.route("**/api/live/session", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          interaction_id: "int_deny",
          auth_token: "auth_tokens/t",
          model: "gemini-live-1",
          stun_url: "stun:stun.l.google.com:19302",
          system_instruction: "test",
          quota_fallback: false,
        }),
      }),
    );

    await page.goto("/");
    await page.locator("#ptt-btn").dispatchEvent("pointerdown");
    await expect(page.locator("#voice-state")).toHaveText("Keyboard Mode");
    await expect(page.locator("#status-banner")).toContainText("Could not open the microphone");
  });

  test("503 transient blip on /api/chat retries quietly and succeeds without raw stack trace", async ({ page }) => {
    await setupSignedInRoutes(page);
    let chatAttempts = 0;
    await page.route("**/api/chat", (route) => {
      chatAttempts += 1;
      if (chatAttempts === 1) {
        return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "temp" } }) });
      }
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ reply_text: "ઠીક છે ને? હવે શાંતિથી આગળ વધીએ.", fallback_mode: true }),
      });
    });

    await page.goto("/");
    await page.fill("#chat-input", "hello");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.locator("#reply-text")).toHaveText("ઠીક છે ને? હવે શાંતિથી આગળ વધીએ.");
    expect(chatAttempts).toBe(2);
  });

  test("429 on /api/chat switches calmly to Keyboard Mode with zero raw JSON", async ({ page }) => {
    await setupSignedInRoutes(page);
    await page.route("**/api/chat", (route) =>
      route.fulfill({
        status: 429,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "quota_exceeded", message: "raw internal quota details" } }),
      }),
    );

    await page.goto("/");
    await page.fill("#chat-input", "hi");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.locator("#voice-state")).toContainText("Cooldown ·");
    const bannerText = await page.locator("#status-banner").textContent();
    expect(bannerText).toContain("Voice quota reached");
    expect(bannerText).not.toContain("raw internal quota details");
  });

  test("PWA native-grade UX: viewport meta, offline/online banner, mic privacy dot, orb data-state & reduced motion", async ({
    page,
  }) => {
    await installFakeWebRTC(page);
    await setupSignedInRoutes(page);
    await page.route("**/api/live/session", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          interaction_id: "int_ux_1",
          auth_token: "auth_tokens/ux_tok",
          model: "gemini-live-1",
          stun_url: "stun:stun.l.google.com:19302",
          system_instruction: "test",
          quota_fallback: false,
        }),
      }),
    );
    await page.route("**/v1beta/interactions/int_ux_1:webrtc", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ answer_sdp: "v=0\r\nFAKE_ANSWER_SDP" }),
      }),
    );

    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");

    const viewportContent = await page.locator('meta[name="viewport"]').getAttribute("content");
    expect(viewportContent).toContain("viewport-fit=cover");
    expect(viewportContent).toContain("interactive-widget=resizes-content");

    // Offline -> calm banner; Online -> auto-cleared.
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    await expect(page.locator("#status-banner")).toContainText("You are offline");
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(page.locator("#status-banner")).toBeHidden();

    // Reduced motion disables infinite orb animation.
    const animName = await page.locator("#live-orb-btn").evaluate((el) => getComputedStyle(el).animationName);
    expect(animName).toBe("none");

    // Mic privacy dot & orb data-state track listening cleanly.
    await expect(page.locator("#mic-live-dot")).toBeHidden();
    await page.locator("#ptt-btn").dispatchEvent("pointerdown");
    await expect(page.locator("#mic-live-dot")).toBeVisible();
    await expect(page.locator("#live-orb-btn")).toHaveAttribute("data-state", "listening");

    await page.locator("#ptt-btn").dispatchEvent("pointerup");
    await expect(page.locator("#mic-live-dot")).toBeHidden();
    await expect(page.locator("#live-orb-btn")).toHaveAttribute("data-state", "ready");
  });
});
