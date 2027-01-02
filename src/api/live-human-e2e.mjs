/**
 * Real multi-turn LIVE `gemini-live-1` human-style E2E test:
 *  - Declares real tool schemas (`memory`, `search_evidence`, `ingest_file`, `run_math`, etc.)
 *  - Turn 1: Gujarati multi-intent prompt triggering real tool call(s) -> `function_result`
 *  - Turn 2: Inline multimodal image input sent mid-session over WebRTC DataChannel
 *  - Turn 3: Follow-up recall referencing Turn 1 tool facts & Turn 2 image
 *
 * Reads GEMINI_API_KEY strictly from env or .dev.vars (NEVER prints or leaks it).
 */

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium } from "@playwright/test";

// Valid 16x16 solid orange PNG (generated offline, base64) for multimodal Live image test.
const ORANGE_PNG_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFUlEQVR4nGP8z8BAATD8J0Y9jQYADfIBD9Q8mYcAAAAASUVORK5CYII=";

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
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      fs.createReadStream(path.join(root, "index.html")).pipe(res);
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

const LIVE_TOOLS = [
  {
    type: "function",
    name: "memory",
    description: "Create/update/read user records in life_logs, goals, tasks, or proofs.",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["create", "read", "update", "delete", "undo"] },
        target_table: { type: "string" },
        data: { type: "object" },
      },
      required: ["action", "target_table"],
    },
  },
  {
    type: "function",
    name: "search_evidence",
    description: "Search curated Gujarati Jivan Vidya Shivir wisdom cards.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string" },
      },
      required: ["query"],
    },
  },
  {
    type: "function",
    name: "ingest_file",
    description: "Record or summarize a file/photo shared by the user.",
    parameters: {
      type: "object",
      properties: {
        file_name: { type: "string" },
        summary: { type: "string" },
      },
      required: ["file_name"],
    },
  },
];

async function main() {
  const apiKey = loadApiKey();
  if (!apiKey) {
    console.log("SKIP: GEMINI_API_KEY not set.");
    process.exit(0);
  }

  console.log("Creating live gemini-live-1 session with structured tool schemas...");
  const cr = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    signal: AbortSignal.timeout(20_000),
    body: JSON.stringify({
      model: "gemini-live-1",
      store: false,
      system_instruction:
        "You are a warm Gujarati companion. Use the provided tools (memory, search_evidence, ingest_file) whenever appropriate, then respond in 1-2 short natural Gujarati sentences.",
      tools: LIVE_TOOLS,
      generation_config: {
        thinking_level: "low",
        speech_config: [{ voice: "Fola", language: "gu-IN" }],
      },
    }),
  });
  if (!cr.ok) throw new Error(`interactions.create HTTP ${cr.status}`);
  const created = await cr.json();

  const tokRes = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/interactions/${encodeURIComponent(created.id)}/auth_tokens`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      signal: AbortSignal.timeout(20_000),
      body: JSON.stringify({}),
    },
  );
  if (!tokRes.ok) throw new Error(`auth_tokens HTTP ${tokRes.status}`);
  const tokData = await tokRes.json();

  const { server, url } = await startLocalUiServer();
  const browser = await chromium.launch({
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
  });

  try {
    const page = await (await browser.newContext({ permissions: ["microphone"] })).newPage();
    await page.goto(url);

    const results = await page.evaluate(
      async ({ interactionId, authToken, pngB64 }) => {
        const dec = new TextDecoder("utf-8");
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }] });
        for (const t of stream.getTracks()) pc.addTrack(t, stream);

        const toolCalls = [];
        const transcriptSources = new Map();
        const turnTexts = [];
        let currentText = "";
        let isIdle = false;
        let openResolve;
        const opened = new Promise((r) => (openResolve = r));
        let dc = null;

        const attach = (ch) => {
          ch.binaryType = "arraybuffer";
          if (!dc) dc = ch;
          ch.onopen = () => openResolve(true);
          ch.onmessage = (evt) => {
            let raw = "";
            if (typeof evt.data === "string") raw = evt.data;
            else if (evt.data instanceof ArrayBuffer || ArrayBuffer.isView(evt.data)) raw = dec.decode(evt.data);
            else return;
            let msg;
            try {
              msg = JSON.parse(raw);
            } catch {
              return;
            }
            if (msg.event_type === "output.transcript.start" && msg.transcript_id && msg.source) {
              transcriptSources.set(msg.transcript_id, msg.source);
              if (msg.source === "model" && currentText) currentText += " ";
            }
            if (msg.event_type === "output.transcript.delta" && msg.text) {
              const src = msg.source || transcriptSources.get(msg.transcript_id) || "model";
              if (src === "model") currentText += msg.text;
            }
            if (msg.event_type === "function_call") {
              toolCalls.push({ call_id: msg.call_id, name: msg.name, arguments: msg.arguments });
              const mockResult =
                msg.name === "search_evidence"
                  ? { ok: true, cards: [{ timestamp: "D3 · 01:05:01", teaching: "શાંતિ એટલે વિરોધ વગરનો સ્વીકાર." }] }
                  : msg.name === "memory"
                    ? { ok: true, record_id: "log_live_1", summary: "Saved low-energy note (energy=2)." }
                    : { ok: true, stored: true };
              ch.send(
                JSON.stringify({
                  event_type: "function_result",
                  call_id: msg.call_id,
                  name: msg.name,
                  is_error: false,
                  result: mockResult,
                }),
              );
            }
            if (msg.event_type === "interaction.status_update" && msg.status === "idle" && currentText.length > 0) {
              isIdle = true;
            }
          };
        };

        attach(pc.createDataChannel("events", { ordered: true }));
        pc.ondatachannel = (e) => attach(e.channel);

        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await new Promise((r) => {
          if (pc.iceGatheringState === "complete") return r();
          setTimeout(r, 4000);
          pc.addEventListener("icegatheringstatechange", () => pc.iceGatheringState === "complete" && r());
        });

        const ans = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/interactions/${encodeURIComponent(interactionId)}:webrtc`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-goog-api-key": authToken },
            body: JSON.stringify({ offer_sdp: pc.localDescription?.sdp || "" }),
          },
        ).then((r) => r.json());
        if (ans.answer_sdp) await pc.setRemoteDescription({ type: "answer", sdp: ans.answer_sdp });

        await Promise.race([opened, new Promise((r) => setTimeout(r, 6000))]);

        const sendAndWait = async (payload, label, maxMs = 18_000) => {
          currentText = "";
          isIdle = false;
          if (!dc || dc.readyState !== "open") {
            turnTexts.push({ label, reply: `(DataChannel not open: state=${dc?.readyState ?? "none"})` });
            return;
          }
          dc.send(JSON.stringify(payload));
          const t0 = Date.now();
          while (Date.now() - t0 < maxMs && !isIdle) {
            await new Promise((r) => setTimeout(r, 250));
          }
          turnTexts.push({ label, reply: currentText.trim() });
        };

        // Turn 1: Multi-intent Gujarati prompt triggering memory + search_evidence
        await sendAndWait(
          {
            event_type: "input",
            content: [
              {
                type: "text",
                text: "આજે મારું એનર્જી લેવલ 2 છે એટલે memory ટૂલથી નોંધી લો, અને search_evidence થી શાંતિ વિશે શોધીને ટૂંકમાં કહો.",
              },
            ],
            mode: "immediate",
          },
          "Turn 1 (memory + search_evidence)",
        );

        // Turn 2: Inline multimodal image sent mid-session
        await sendAndWait(
          {
            event_type: "input",
            content: [
              { type: "image", mime_type: "image/png", data: pngB64 },
              { type: "text", text: "આ ફોટામાં તમને કયો રંગ દેખાય છે? એક ટૂંકા ગુજરાતી વાક્યમાં કહો." },
            ],
            mode: "immediate",
          },
          "Turn 2 (inline PNG photo)",
        );

        // Turn 3: Follow-up recall referencing Turn 1 & Turn 2
        await sendAndWait(
          {
            event_type: "input",
            content: [
              {
                type: "text",
                text: "એક વાક્યમાં યાદ અપાવો — મારું આજનું એનર્જી લેવલ કેટલું હતું અને મેં કયા રંગનો ફોટો મોકલ્યો હતો?",
              },
            ],
            mode: "immediate",
          },
          "Turn 3 (cross-turn recall)",
        );

        stream.getTracks().forEach((t) => t.stop());
        pc.close();
        return { toolCalls, turnTexts };
      },
      { interactionId: created.id, authToken: tokData.auth_token, pngB64: ORANGE_PNG_B64 },
    );

    console.log("\n=== REAL TOOL CALLS EMITTED BY LIVE gemini-live-1 ===");
    console.log(JSON.stringify(results.toolCalls, null, 2));
    console.log("\n=== MULTI-TURN LIVE TRANSCRIPTS ===");
    for (const t of results.turnTexts) {
      console.log(`  [${t.label}] -> ${t.reply || "(no text)"}`);
    }
    console.log("\nMULTI-TURN LIVE E2E FINISHED.");
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error("LIVE HUMAN E2E FAILED:", err.message);
  process.exit(1);
});
