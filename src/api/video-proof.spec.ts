import { expect, test } from "@playwright/test";

// Tiny valid 1x1 PNG buffer for photo upload proof.
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

test("video proof: file + photo upload, live voice user & model thread bubbles, and Live orb overlay", async ({
  page,
}, testInfo) => {
  await page.addInitScript(() => {
    const state = {
      localChannel: null as null | { onmessage: ((e: { data: unknown }) => void) | null },
    };
    (window as unknown as Record<string, unknown>).__lcProof = state;
    const track = { enabled: false, stop() {} };
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: async () => ({ getAudioTracks: () => [track], getTracks: () => [track] }) },
    });
    class MockPC {
      iceGatheringState = "complete";
      localDescription = { sdp: "v=0" };
      ondatachannel = null;
      ontrack = null;
      addTrack() {}
      addEventListener() {}
      removeEventListener() {}
      createDataChannel() {
        const ch = {
          label: "events",
          binaryType: "arraybuffer",
          readyState: "open",
          onmessage: null,
          send() {},
        };
        state.localChannel = ch;
        return ch;
      }
      async createOffer() {
        return { type: "offer", sdp: "v=0" };
      }
      async setLocalDescription() {}
      async setRemoteDescription() {}
      close() {}
    }
    (window as unknown as Record<string, unknown>).RTCPeerConnection = MockPC;
  });

  await page.route("**/api/me", (r) =>
    r.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        user_id: "google:proof",
        email: "prince@example.com",
        name: "Prince Patel",
        picture: null,
        d1_ready: true,
      }),
    }),
  );
  await page.route("**/api/settings/gemini-key", (r) =>
    r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ configured: true, source: "byok" }) }),
  );
  await page.route("**/api/live/session", (r) =>
    r.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        interaction_id: "int_proof",
        auth_token: "auth_tokens/proof",
        model: "gemini-live-1",
        stun_url: "stun:stun.l.google.com:19302",
        system_instruction: "test",
        quota_fallback: false,
      }),
    }),
  );
  await page.route("**/v1beta/interactions/int_proof:webrtc", (r) =>
    r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ answer_sdp: "v=0" }) }),
  );
  await page.route("**/api/chat", (r) =>
    r.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        reply_text: "બહુ સરસ! તમારો ફોટો અને નોટ મળી ગયા છે.",
        fallback_mode: false,
      }),
    }),
  );

  await page.goto("/");
  await page.waitForTimeout(300);

  // 1. Attach both a photo (PNG) and a document (TXT) via composer upload input.
  await page.setInputFiles("#file-input", [
    { name: "workout-proof.png", mimeType: "image/png", buffer: TINY_PNG },
    { name: "study-notes.txt", mimeType: "text/plain", buffer: Buffer.from("Lab 4 part A done") },
  ]);
  await expect(page.locator(".attachment-chip")).toHaveCount(2);
  await page.screenshot({
    path: `test-results/screenshots/proof-01-attachments-${testInfo.project.name}.png`,
    fullPage: true,
  });

  // 2. Send attached files + Gujarati note into thread.
  await page.fill("#chat-input", "આજે મારું કામ પૂરું થયું.");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.locator(".msg-user").first()).toContainText("આજે મારું કામ પૂરું થયું.");
  await expect(page.locator(".msg-att-img")).toBeVisible();
  await page.waitForTimeout(300);

  // 3. Hold-to-Speak live voice -> stream BOTH user + model bubbles into #thread!
  await page.locator("#ptt-btn").dispatchEvent("pointerdown");
  await expect(page.locator("#voice-state")).toHaveText("Listening");
  await page.evaluate(() => {
    const ch = (window as unknown as { __lcProof: { localChannel: { onmessage: (e: { data: unknown }) => void } } })
      .__lcProof.localChannel;
    const enc = new TextEncoder();
    const push = (obj: unknown) => ch.onmessage({ data: enc.encode(JSON.stringify(obj)).buffer });
    push({ event_type: "output.transcript.start", transcript_id: "u1", source: "user" });
    push({ event_type: "output.transcript.delta", transcript_id: "u1", text: "બોલો, હવે શાંતિ લાગે છે." });
    push({ event_type: "output.transcript.stop", transcript_id: "u1" });
    push({ event_type: "output.transcript.start", transcript_id: "m1", source: "model" });
    push({ event_type: "output.transcript.delta", transcript_id: "m1", text: "એટલે તો! વાત પહોંચે છે?" });
    push({ event_type: "output.transcript.stop", transcript_id: "m1" });
  });
  await page.locator("#ptt-btn").dispatchEvent("pointerup");

  await expect(page.locator("#thread .msg-user").nth(1)).toHaveText("બોલો, હવે શાંતિ લાગે છે.");
  await expect(page.locator("#thread .msg-model-text").first()).toHaveText("બહુ સરસ! તમારો ફોટો અને નોટ મળી ગયા છે.");
  await expect(page.locator("#thread .msg-model-text").nth(1)).toHaveText("એટલે તો! વાત પહોંચે છે?");
  await page.screenshot({
    path: `test-results/screenshots/proof-02-voice-thread-${testInfo.project.name}.png`,
    fullPage: true,
  });

  // 4. Open full-screen Live Voice Orb overlay briefly for video proof.
  await page.getByRole("button", { name: "Open Live voice mode" }).click();
  await expect(page.getByRole("dialog", { name: "Live Voice Mode" })).toBeVisible();
  await page.waitForTimeout(500);
  await page.screenshot({
    path: `test-results/screenshots/proof-03-live-orb-${testInfo.project.name}.png`,
    fullPage: true,
  });
});
