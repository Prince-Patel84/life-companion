/**
 * Live multi-turn human follow-up conversation test verifying Antigravity-style
 * rolling context compaction against real `gemini-3.5-flash-lite`.
 *
 * Turn 1 introduces "આરવ" + "શુક્રવાર" + "લેબ 4".
 * Several filler follow-up turns force compaction past the recent window (8 turns).
 * Final follow-up asks Gemini to recall the name, deadline day, and task from Turn 1!
 */

import fs from "node:fs";
import path from "node:path";
import { generateTextFallbackReply } from "./gemini.ts";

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
    console.log("SKIP: GEMINI_API_KEY not set.");
    process.exit(0);
  }

  const history = [
    { role: "user", text: "નમસ્તે! મારું નામ આરવ છે અને મારે શુક્રવારે લેબ 4 સબમિટ કરવાની છે." },
    { role: "model", text: "નમસ્તે આરવ! શુક્રવારની લેબ 4 યાદ રહેશે." },
    { role: "user", text: "આજે થોડો થાક લાગ્યો છે." },
    { role: "model", text: "કાંઈ વાંધો નહીં, આજે હળવેથી આગળ વધીએ." },
    { role: "user", text: "બપોરે 20 મિનિટ ચાલવા ગયો હતો." },
    { role: "model", text: "બહુ સરસ, ચાલવાથી મન હળવું થાય." },
    { role: "user", text: "હવે પાણી પીને બેઠો છું." },
    { role: "model", text: "વાહ, હવે એકદમ શાંતિથી વાત કરીએ." },
    { role: "user", text: "સાંજે મિત્ર સાથે ચા પીધી હતી." },
    { role: "model", text: "સરસ, મિત્ર સાથે સમય વિતાવવો સારો લાગે." },
    { role: "user", text: "હવે થોડું ધ્યાન પાછું લાવવું છે." },
    { role: "model", text: "બોલો, શેનાથી શરૂઆત કરવી ગમશે?" },
  ];

  const followUp = "એક નાની યાદ અપાવશો — મારું નામ શું છે અને મારે કયા દિવસે શું સબમિટ કરવાનું હતું?";
  console.log(`Sending follow-up across ${history.length} prior turns (forcing compaction)...`);
  const res = await generateTextFallbackReply(apiKey, followUp, history);
  console.log("Real Gujarati recall reply:", res.reply_text);

  const recalledName = res.reply_text.includes("આરવ");
  const recalledDay = res.reply_text.includes("શુક્રવાર");
  const recalledLab = res.reply_text.includes("લેબ 4") || res.reply_text.includes("લેબ-4") || res.reply_text.includes("લેબ");
  console.log(`Recall check -> name=${recalledName}, day=${recalledDay}, task=${recalledLab}`);
  if (!recalledName || !recalledDay || !recalledLab) {
    throw new Error("Context compaction failed to preserve Turn 1 facts!");
  }
  console.log("LIVE MULTI-TURN CONTEXT RECALL PASSED.");
}

main().catch((err) => {
  console.error("LIVE MULTI-TURN FAILED:", err.message);
  process.exit(1);
});
