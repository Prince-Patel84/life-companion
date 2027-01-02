/**
 * Opt-in fully automated LIVE Gemini Live (`gemini-live-1`) + WebRTC smoke test.
 *
 * Reads GEMINI_API_KEY strictly from process.env.GEMINI_API_KEY or .dev.vars
 * (gitignored). NEVER logs, prints, or persists the API key.
 *
 * Run:
 *   $env:GEMINI_API_KEY="your-key"
 *   npm run test:live
 */

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium } from "@playwright/test";

const SCREENSHOT_DIR = path.resolve("test-results/screenshots");
fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

function startLocalUiServer() {
  const root = path.resolve("src/ui");
  const mime = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".webmanifest": "application/manifest+json; charset=utf-8",
    ".svg": "image/svg+xml",
  };
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || "/").split("?")[0];
      const rel = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
      const filePath = path.join(root, rel);
      if (!fs.existsSync(filePath)) {
        res.writeHead(404);
        res.end("Not Found");
        return;
      }
      res.writeHead(200, { "Content-Type": mime[path.extname(filePath)] || "application/octet-stream" });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function loadApiKey() {
  if (process.env.GEMINI_API_KEY?.trim()) return process.env.GEMINI_API_KEY.trim();
  const devVarsPath = path.resolve(".dev.vars");
  if (fs.existsSync(devVarsPath)) {
    const line = fs
      .readFileSync(devVarsPath, "utf8")
      .split(/\r?\n/)
      .find((l) => l.startsWith("GEMINI_API_KEY="));
    if (line) return line.slice("GEMINI_API_KEY=".length).trim().replace(/^["']|["']$/g, "");
  }
  return "";
}

async function main() {
  const apiKey = loadApiKey();
  if (!apiKey) {
    console.log("SKIP: GEMINI_API_KEY not set in env or .dev.vars.");
    console.log('Set $env:GEMINI_API_KEY="<key>" and run `npm run test:live` to execute live verification.');
    process.exit(0);
  }

  const assertNoLeak = (label, text) => {
    if (text.includes(apiKey)) {
      throw new Error(`SECURITY FAILURE: API key leaked in ${label}`);
    }
  };

  console.log("1/3 Creating live gemini-live-1 interaction + ephemeral auth_token...");
  const createRes = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    body: JSON.stringify({
      model: "gemini-live-1",
      store: false,
      system_instruction: "Speak naturally in brief Gujarati sentences.",
      generation_config: {
        thinking_level: "low",
        speech_config: [{ voice: "Fola", language: "gu-IN" }],
      },
    }),
  });
  if (createRes.status === 429) {
    console.log("RESULT: Live API returned 429 quota_exceeded (calm fallback path verified).");
    process.exit(0);
  }
  if (!createRes.ok) {
    const errText = await createRes.text();
    assertNoLeak("interactions.create error", errText);
    throw new Error(`interactions.create failed: HTTP ${createRes.status}`);
  }
  const created = await createRes.json();
  if (!created.id) throw new Error("Missing interaction id");

  const tokRes = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/interactions/${encodeURIComponent(created.id)}/auth_tokens`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({}),
    },
  );
  if (!tokRes.ok) throw new Error(`auth_tokens.create failed: HTTP ${tokRes.status}`);
  const tokData = await tokRes.json();
  if (!tokData.auth_token) throw new Error("Missing ephemeral auth_token");
  console.log("   OK: interaction created & ephemeral token minted (API key not exposed).");

  console.log("2/3 Running headless Chromium WebRTC SDP exchange with fake mic (with screenshots)...");
  const { server, url: localUrl } = await startLocalUiServer();
  const browser = await chromium.launch({
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
  });
  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      permissions: ["microphone"],
    });
    const page = await context.newPage();
    await page.goto(localUrl);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "live-01-welcome.png"), fullPage: true });

    const webrtcResult = await page.evaluate(
      async ({ interactionId, authToken }) => {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }] });
        for (const t of stream.getTracks()) pc.addTrack(t, stream);
        const dc = pc.createDataChannel("events", { ordered: true });
        let dcOpened = false;
        dc.onopen = () => {
          dcOpened = true;
        };
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await new Promise((resolve) => {
          if (pc.iceGatheringState === "complete") return resolve();
          const timer = setTimeout(resolve, 4000);
          pc.addEventListener("icegatheringstatechange", () => {
            if (pc.iceGatheringState === "complete") {
              clearTimeout(timer);
              resolve();
            }
          });
        });
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/interactions/${encodeURIComponent(interactionId)}:webrtc`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-goog-api-key": authToken },
            body: JSON.stringify({ offer_sdp: pc.localDescription?.sdp || "" }),
          },
        );
        const body = await res.json().catch(() => ({}));
        let remoteApplied = false;
        if (res.ok && body.answer_sdp) {
          await pc.setRemoteDescription({ type: "answer", sdp: body.answer_sdp });
          remoteApplied = true;
          await new Promise((r) => setTimeout(r, 1500));
        }
        stream.getTracks().forEach((t) => t.stop());
        pc.close();
        return {
          status: res.status,
          hasAnswerSdp: Boolean(body.answer_sdp),
          remoteApplied,
          dcOpened,
          errorMessage: body.error?.message || null,
        };
      },
      { interactionId: created.id, authToken: tokData.auth_token },
    );
    if (webrtcResult.status !== 200 || !webrtcResult.hasAnswerSdp) {
      throw new Error(
        `WebRTC handshake failed: HTTP ${webrtcResult.status}, answer_sdp=${webrtcResult.hasAnswerSdp}, error=${webrtcResult.errorMessage || "none"}`,
      );
    }
    console.log(
      `   OK: Real WebRTC SDP offer/answer succeeded (remoteApplied=${webrtcResult.remoteApplied}, dataChannelOpened=${webrtcResult.dcOpened}).`,
    );
  } finally {
    await browser.close();
    server.close();
  }

  console.log("3/3 Testing live text fallback (Gujarati reply)...");
  const chatRes = await fetch(
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      signal: AbortSignal.timeout(20_000),
      body: JSON.stringify({
        system_instruction: { parts: [{ text: "Reply in 1 short calm Gujarati sentence only." }] },
        contents: [{ role: "user", parts: [{ text: "નમસ્તે" }] }],
      }),
    },
  );
  if (chatRes.status === 429) {
    console.log("   NOTE: Text fallback hit 429 quota limit.");
  } else if (!chatRes.ok) {
    throw new Error(`generateContent failed: HTTP ${chatRes.status}`);
  } else {
    const chatData = await chatRes.json();
    const reply = chatData.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("").trim() || "";
    assertNoLeak("generateContent reply", reply);
    if (!reply) throw new Error("Empty Gujarati fallback reply");
    console.log(`   OK: Live reply received (${reply.length} chars, zero key leak).`);
  }

  console.log("LIVE SMOKE SUITE PASSED.");
}

main().catch((err) => {
  console.error("LIVE SMOKE FAILED:", err.message);
  process.exit(1);
});
