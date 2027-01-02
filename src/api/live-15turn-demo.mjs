/**
 * Real 15-turn live Gujarati human conversation demo with Antigravity-style
 * context compaction + real Playwright .webm video & .png screenshots.
 *
 * Reads GEMINI_API_KEY strictly from env or .dev.vars (NEVER prints or leaks it).
 */

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium } from "@playwright/test";
import { compactConversationContext } from "./context.ts";
import { generateTextFallbackReply } from "./gemini.ts";

const SCREENSHOT_DIR = path.resolve("test-results/screenshots");
const VIDEO_DIR = path.resolve("test-results/demo-15turn-video");
fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
fs.mkdirSync(VIDEO_DIR, { recursive: true });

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

const USER_TURNS = [
  "નમસ્તે! મારું નામ આરવ છે અને મારે શુક્રવારે લેબ 4 સબમિટ કરવાની છે.",
  "આજે સવારે મોડો ઉઠ્યો એટલે થોડો થાક લાગે છે.",
  "બપોરે 20 મિનિટ ચાલવા ગયો હતો.",
  "પાણી પણ પૂરતું પીધું છે આજે.",
  "બસ થોડી વાર સાંભળો, કંઈ સલાહ ન આપતા.",
  "હમણાં મિત્ર સાથે ચા પીને પાછો આવ્યો.",
  "હવે થોડું મન શાંત થયું છે.",
  "મને 10 મિનિટનું એક નાનું પગલું સૂચવશો?",
  "એના કરતાં પણ નાનું, 2 મિનિટનું કહી દો.",
  "સારું, મેં ફાઈલ ખોલીને પહેલી 2 લાઈન જોઈ લીધી.",
  "આજે મને જીવન વિદ્યાની શાંતિ વાળી વાત યાદ આવી.",
  "હા, વિરોધ ન થાય તો મન હળવું રહે છે.",
  "રાત્રે વહેલો સૂવાનો વિચાર છે.",
  "કાલ માટે એક સરસ નાનો ઇરાદો શું રાખું?",
  "એક યાદ અપાવશો — મારું નામ શું છે અને મારે કયા દિવસે શું સબમિટ કરવાનું હતું?",
];

async function main() {
  const apiKey = loadApiKey();
  if (!apiKey) {
    console.log("SKIP: GEMINI_API_KEY not set.");
    process.exit(0);
  }

  const history = [];
  const transcript = [];

  console.log("=== RUNNING REAL 15-TURN LIVE GUJARATI CONVERSATION ===\n");
  for (let i = 0; i < USER_TURNS.length; i++) {
    const userMsg = USER_TURNS[i];
    const compacted = compactConversationContext(history);
    const res = await generateTextFallbackReply(apiKey, userMsg, history);
    const reply = res.reply_text;
    console.log(
      `[Turn ${i + 1}/15 | compacted=${compacted.compactedCount}, tokens~${compacted.estimatedTokens}]`,
    );
    console.log(`  User:      ${userMsg}`);
    console.log(`  Companion: ${reply}\n`);
    history.push({ role: "user", text: userMsg });
    history.push({ role: "model", text: reply });
    transcript.push({ user: userMsg, model: reply });
  }

  const finalReply = transcript[transcript.length - 1].model;
  const recalledName = finalReply.includes("આરવ");
  const recalledDay = finalReply.includes("શુક્રવાર");
  const recalledTask = finalReply.includes("લેબ");
  console.log(
    `=== RECALL CHECK ON TURN 15: name=${recalledName}, day=${recalledDay}, task=${recalledTask} ===\n`,
  );

  // Record real Playwright .webm video + screenshots of the entire 15-turn thread!
  const { server, url } = await startLocalUiServer();
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      recordVideo: { dir: VIDEO_DIR, size: { width: 1280, height: 800 } },
    });
    const page = await ctx.newPage();
    await page.route("**/api/me", (r) =>
      r.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          user_id: "google:demo",
          email: "aarav@example.com",
          name: "Aarav",
          picture: null,
          d1_ready: true,
        }),
      }),
    );
    await page.route("**/api/settings/gemini-key", (r) =>
      r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ configured: true, source: "byok" }) }),
    );
    let turnCursor = 0;
    await page.route("**/api/chat", (r) => {
      const pair = transcript[Math.min(turnCursor, transcript.length - 1)];
      turnCursor += 1;
      return r.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ reply_text: pair.model, fallback_mode: false }),
      });
    });

    await page.goto(url);
    await page.waitForSelector("#signed-in-view:not(.hidden)");

    for (let i = 0; i < transcript.length; i++) {
      await page.fill("#chat-input", transcript[i].user);
      await page.locator("#chat-send-btn").click();
      await page.waitForTimeout(280);
    }

    // Pause briefly at bottom (Turn 15 recall visible) & capture full screenshot.
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "demo-15turn-desktop.png"), fullPage: false });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "demo-15turn-mobile.png"), fullPage: false });

    const videoPath = await page.video().path();
    await ctx.close();
    console.log(`VIDEO SAVED: ${videoPath}`);
    console.log(`SCREENSHOTS: ${path.join(SCREENSHOT_DIR, "demo-15turn-desktop.png")}`);
    console.log(`SCREENSHOTS: ${path.join(SCREENSHOT_DIR, "demo-15turn-mobile.png")}`);
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error("15-TURN DEMO FAILED:", err.message);
  process.exit(1);
});
