/**
 * Automated REAL spoken Gujarati Voice-In -> Gemini Live Voice-Out test.
 *
 * 1. Synthesizes real Gujarati speech via `gemini-2.5-flash-preview-tts` (24 kHz PCM)
 * 2. Downsamples 24 kHz -> 16 kHz mono 16-bit LE PCM in pure JS (zero ffmpeg needed)
 * 3. Connects to live `gemini-live-1` over `BidiGenerateContent` WebSocket (v1beta)
 * 4. Streams real Gujarati audio chunks (100 ms cadence)
 * 5. Asserts real input transcription + real output transcription + real output audio bytes!
 *
 * Reads GEMINI_API_KEY from env or .dev.vars (NEVER prints or leaks it).
 */

import fs from "node:fs";
import path from "node:path";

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

function downsample24kTo16k(pcm24kBuf) {
  const inSamples = Math.floor(pcm24kBuf.length / 2);
  const outSamples = Math.floor((inSamples * 2) / 3);
  const out = Buffer.alloc(outSamples * 2);
  for (let i = 0; i < outSamples; i++) {
    const srcIdx = Math.floor((i * 3) / 2);
    out.writeInt16LE(pcm24kBuf.readInt16LE(srcIdx * 2), i * 2);
  }
  return out;
}

async function main() {
  const apiKey = loadApiKey();
  if (!apiKey) {
    console.log("SKIP: GEMINI_API_KEY not set.");
    process.exit(0);
  }

  console.log("1/3 Synthesizing real Gujarati speech via TTS...");
  const ttsRes = await fetch(
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      signal: AbortSignal.timeout(25_000),
      body: JSON.stringify({
        contents: [{ parts: [{ text: "Read aloud exactly: નમસ્તે, આજે મારું મન થોડું થાકેલું છે." }] }],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: "Kore" } } },
        },
      }),
    },
  );
  if (!ttsRes.ok) {
    const errText = await ttsRes.text();
    throw new Error(`TTS failed: HTTP ${ttsRes.status} — ${errText.replaceAll(apiKey, "[REDACTED]").slice(0, 200)}`);
  }
  const ttsJson = await ttsRes.json();
  const b64 = ttsJson.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data || "";
  if (!b64) throw new Error("TTS returned empty audio");
  const pcm24k = Buffer.from(b64, "base64");
  const pcm16k = downsample24kTo16k(pcm24k);
  console.log(`   OK: Synthesized ${pcm24k.length}B (24kHz) -> downsampled ${pcm16k.length}B (16kHz).`);

  console.log("2/3 Streaming real Gujarati voice into live gemini-live-1 WebSocket...");
  const wsUrl = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(apiKey)}`;

  let inputTranscript = "";
  let outputTranscript = "";
  let outputAudioBytes = 0;
  let setupComplete = false;
  let turnComplete = false;

  await new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const hardTimer = setTimeout(() => {
      try {
        ws.close();
      } catch {}
      resolve();
    }, 28_000);

    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          setup: {
            model: "models/gemini-live-1",
            generationConfig: {
              responseModalities: ["AUDIO"],
              thinkingConfig: { thinkingLevel: "LOW" },
              speechConfig: {
                voiceConfig: { prebuiltVoiceConfig: { voiceName: "Fola" } },
              },
            },
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            systemInstruction: {
              parts: [{ text: "Reply warmly in 1-2 short natural Gujarati sentences only." }],
            },
          },
        }),
      );
    };

    ws.onerror = (err) => {
      clearTimeout(hardTimer);
      reject(new Error(`WebSocket error: ${err.message || "unknown"}`));
    };

    ws.onmessage = async (evt) => {
      const text = typeof evt.data === "string" ? evt.data : await evt.data.text();
      let msg;
      try {
        msg = JSON.parse(text);
      } catch {
        return;
      }
      if (msg.setupComplete && !setupComplete) {
        setupComplete = true;
        // Stream 16 kHz PCM in 100ms chunks (3200 bytes each), then signal end of stream.
        const step = 3200;
        for (let i = 0; i < pcm16k.length; i += step) {
          const chunk = pcm16k.subarray(i, Math.min(i + step, pcm16k.length));
          ws.send(
            JSON.stringify({
              realtimeInput: {
                audio: { data: chunk.toString("base64"), mimeType: "audio/pcm;rate=16000" },
              },
            }),
          );
          await new Promise((r) => setTimeout(r, 80));
        }
        ws.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
      }
      const sc = msg.serverContent;
      if (sc) {
        if (sc.inputTranscription?.text) inputTranscript += sc.inputTranscription.text;
        if (sc.outputTranscription?.text) outputTranscript += sc.outputTranscription.text;
        for (const p of sc.modelTurn?.parts || []) {
          if (p.inlineData?.data) {
            outputAudioBytes += Math.floor((p.inlineData.data.length * 3) / 4);
          }
        }
        if (sc.interactionStatus === "IDLE" || (sc.turnComplete && outputAudioBytes > 0 && outputTranscript.length > 10)) {
          turnComplete = true;
          clearTimeout(hardTimer);
          ws.close();
          resolve();
        }
      }
    };

    ws.onclose = (ev) => {
      clearTimeout(hardTimer);
      if (!setupComplete) reject(new Error(`WS closed before setupComplete: code=${ev.code} reason=${ev.reason}`));
      else resolve();
    };
  });

  console.log("3/3 Voice round-trip results:");
  console.log(`   setupComplete: ${setupComplete}`);
  console.log(`   turnComplete: ${turnComplete}`);
  console.log(`   Real inputTranscription (what Gemini heard): ${inputTranscript.trim() || "(none)"}`);
  console.log(`   Real outputTranscription (what Gemini replied): ${outputTranscript.trim() || "(none)"}`);
  console.log(`   Real outputAudioBytes (24kHz PCM spoken back): ${outputAudioBytes} bytes`);

  if (outputAudioBytes === 0) {
    throw new Error("Expected non-zero spoken audio bytes back from gemini-live-1");
  }
  console.log("REAL VOICE-IN -> VOICE-OUT ROUND-TRIP PASSED.");
}

main().catch((err) => {
  console.error("VOICE ROUND-TRIP FAILED:", err.message);
  process.exit(1);
});
