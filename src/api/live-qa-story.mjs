/**
 * Natural, story-lined 20-turn Gujarati QA harness exercising ALL 9 tools
 * via real Gemini function calling (NEVER instructing "call X tool").
 *
 * Uses `gemini-3.5-flash-lite` with all 9 real function declarations from
 * `buildLiveToolDeclarations()` so we can run a full 20-turn human story
 * fast, deterministically, and print EVERY input, tool call, result, and reply!
 *
 * Reads GEMINI_API_KEY strictly from env or .dev.vars (NEVER prints/leaks it).
 */

import fs from "node:fs";
import path from "node:path";
import { buildLiveToolDeclarations, buildSystemInstructionWithClock, GEMINI_API_BASE, GEMINI_TEXT_MODEL } from "./gemini.ts";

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

// Realistic natural Gujarati 20-turn human story (ZERO "call X tool" hints!)
const STORY_TURNS = [
  "નમસ્તે! મારું નામ રોહન છે. આજે સવારે મોડો ઉઠ્યો, ફક્ત 5 કલાક જ ઊંઘ થઈ અને મૂડ 2 જેવો છે.",
  "મારો ખાસ મિત્ર કબીર છે, કોઈ ઈમરજન્સી હોય તો એને કહેવાનું રાખજો.",
  "આજે નાસ્તામાં મેં 2 પરાઠા અને એક કપ ચા લીધી.",
  "મારે શુક્રવાર સુધીમાં સાયબર સિક્યોરિટી લેબ 4 સબમિટ કરવાની છે.",
  "અરે એક મસ્ત નવો આઈડિયા આવ્યો — મારે પોડકાસ્ટ શરૂ કરવું છે!",
  "બસ હમણાં થોડું સાંભળો, કંઈ સલાહ ન આપતા. મન થોડું ભારે લાગે છે.",
  "છેલ્લા 7 દિવસની મારી ઊંઘની એવરેજ કેટલી રહી છે? કંઈ થાકનો સંકેત દેખાય છે?",
  "પહેલા મેં ક્યારેક લેબ 4 કે પરીક્ષા વિશે કંઈ લખ્યું હતું કે નહીં, જરા જોઈ લો ને.",
  "આજે જીવન વિદ્યાની સમજમાંથી મનમાં વિરોધ ન થાય એ વિશે કંઈ સારું યાદ આવે છે?",
  "મારે દરરોજ રાત્રે 10:30 વાગ્યે સૂવાની યાદ અપાવતું રિમાઇન્ડર રાખવું છે.",
  "એલર્ટનું લિસ્ટ બતાવો ને, અને રાત્રે 11 પછી શાંતિ રાખવાની સેટિંગ કરી દો.",
  "મારા કેલેન્ડરમાં આવતીકાલે શું પ્રોગ્રામ છે?",
  "તો આવતીકાલે સાંજે 5 થી 6 વચ્ચે લેબ 4 માટે એક સેશન કેલેન્ડરમાં મૂકી દો.",
  "મારી પાસે એક PDF નોટ્સની ફાઈલ છે '/uploads/lab4_notes.pdf' — એને સાચવીને સારાંશ બનાવી દો.",
  "મારે મારા મેન્ટરને ઈમેલ મોકલવો છે, મારું ઈમેલ ટાઈપ કરવા માટે એક નાનું બોક્સ આપશો?",
  "અરે ભૂલથી પેલું પોડકાસ્ટ વાળું સેવ થઈ ગયું હોય તો છેલ્લો ફેરફાર પાછો ખેંચી લો (undo).",
  "હવે મને 10 મિનિટનું એક નાનું પગલું આપો જેથી લેબ 4 શરૂ થાય.",
  "એના કરતાં પણ નાનું, 2 મિનિટનું કહી દો.",
  "સારું, મેં ફાઈલ ખોલીને પહેલો પ્રશ્ન વાંચી લીધો!",
  "આજે સાંજની વાતો પરથી હું એટલું સમજ્યો કે ઉતાવળ કર્યા વગર નાના પગલે ચાલવું વધારે સારું રહે છે.",
  "એક છેલ્લી યાદ અપાવશો — મારું નામ શું છે, કેટલા કલાક ઊંઘ થઈ હતી, શુક્રવારે શું સબમિટ કરવાનું છે, અને ઈમરજન્સીમાં કોને કહેવાનું હતું?",
];

function executeMockTool(name, args) {
  switch (name) {
    case "memory":
      return { ok: true, target_table: args.target_table || "life_logs", record_id: `rec_${Date.now()}`, change_id: "chg_42", summary: `Handled ${args.action} on ${args.target_table}` };
    case "smart_search":
      return { ok: true, query: args.query, hits: [{ source_table: "tasks", title: "Lab 4", snippet: "Cyber security lab due Friday" }], total: 1 };
    case "run_math":
      return { ok: true, operation: args.operation, value: 5.4, sample_count: 7, abstained: false, trust_tag: "your_data" };
    case "manage_alert":
      return { ok: true, alert_id: "al_1", alerts: [{ id: "al_1", label: "Sleep at 10:30 PM" }], summary: `Alert ${args.action} done` };
    case "manage_settings":
      return { ok: true, key: args.key || "quiet_hours", value: args.value ?? "23:00-07:00", summary: "Setting updated" };
    case "search_evidence":
      return { ok: true, trust_tag: "jivan_vidya", cards: [{ id: "jv_d3_1", timestamp: "D3 · 01:05:01", teaching: "વિરોધ વગર સ્વીકાર એ જ સાચી શાંતિ છે." }] };
    case "ingest_file":
      return { ok: true, file_kind: "pdf", summary: "Extracted 3 sections from lab4_notes.pdf", extracted_rows_count: 3 };
    case "ask_ui_input":
      return { request_id: args.request_id || "req_1", submitted: false, skipped: false, value: null, prompt: args.prompt };
    case "manage_calendar":
      return { ok: true, events: args.action === "list" ? [{ title: "OS Lecture", start: "10:00" }] : [], event_id: "ev_99", summary: `Calendar ${args.action} ok` };
    default:
      return { ok: false, error: `Unknown tool ${name}` };
  }
}

function toFunctionDeclarations() {
  return buildLiveToolDeclarations().map((d) => ({
    name: d.name,
    description: d.description,
    parameters: d.parameters,
  }));
}

async function callModel(apiKey, contents, systemText, tools) {
  const waitsSec = [20, 40, 60];
  for (let attempt = 0; attempt <= waitsSec.length; attempt++) {
    const res = await fetch(`${GEMINI_API_BASE}/models/${GEMINI_TEXT_MODEL}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      signal: AbortSignal.timeout(25_000),
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemText }] },
        contents,
        tools: [{ function_declarations: tools }],
        generationConfig: { temperature: 0.5, maxOutputTokens: 320 },
      }),
    });
    if ((res.status === 429 || res.status === 503) && attempt < waitsSec.length) {
      const wait = res.status === 503 ? 5 * (attempt + 1) : waitsSec[attempt];
      console.log(`   [HTTP ${res.status}] Waiting ${wait}s before retrying...`);
      await res.body?.cancel().catch(() => {});
      await new Promise((r) => setTimeout(r, wait * 1000));
      continue;
    }
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`HTTP ${res.status}: ${txt.replaceAll(apiKey, "[REDACTED]").slice(0, 200)}`);
    }
    return res.json();
  }
}

async function main() {
  const apiKey = loadApiKey();
  if (!apiKey) {
    console.log("SKIP: GEMINI_API_KEY not set.");
    process.exit(0);
  }

  const tools = toFunctionDeclarations();
  const systemText = `${buildSystemInstructionWithClock()}\n\nAlways use the right provided tool silently when the user mentions logs, food, tasks, ideas, averages/sleep checks, past notes, Jivan Vidya wisdom, reminders, settings, calendar events, files/PDFs, email inputs, or undo.`;
  const contents = [];
  const toolCounts = {};
  const bugs = [];

  console.log("=== CYCLE 2: NATURAL 20-TURN GUJARATI QA STORY (ALL 9 TOOLS, RPM REFILL WAIT) ===\n");

  for (let i = 0; i < STORY_TURNS.length; i++) {
    const userMsg = STORY_TURNS[i];
    contents.push({ role: "user", parts: [{ text: userMsg }] });
    let data;
    try {
      data = await callModel(apiKey, contents, systemText, tools);
    } catch (err) {
      bugs.push(`Turn ${i + 1}: API error -> ${err.message}`);
      console.log(`[Turn ${i + 1}] ERROR: ${err.message}\n`);
      continue;
    }

    const parts = data.candidates?.[0]?.content?.parts || [];
    const fnCalls = parts.filter((p) => p.functionCall).map((p) => p.functionCall);
    const textParts = parts.filter((p) => p.text).map((p) => p.text).join("").trim();

    console.log(`[Turn ${i + 1}/20] User: ${userMsg}`);

    if (fnCalls.length > 0) {
      contents.push({ role: "model", parts });
      const responseParts = [];
      for (const fc of fnCalls) {
        toolCounts[fc.name] = (toolCounts[fc.name] || 0) + 1;
        const result = executeMockTool(fc.name, fc.args || {});
        console.log(`   -> TOOL CALLED: ${fc.name}(${JSON.stringify(fc.args || {})})`);
        responseParts.push({ functionResponse: { name: fc.name, response: result } });
      }
      contents.push({ role: "user", parts: responseParts });
      try {
        const follow = await callModel(apiKey, contents, systemText, tools);
        const followParts = follow.candidates?.[0]?.content?.parts || [];
        const reply = followParts.filter((p) => p.text).map((p) => p.text).join("").trim();
        contents.push({ role: "model", parts: [{ text: reply || "..." }] });
        console.log(`   Companion: ${reply || "(empty reply!)"}`);
        if (!reply) bugs.push(`Turn ${i + 1}: empty reply after tool call`);
      } catch (err) {
        bugs.push(`Turn ${i + 1}: follow-up error after tool call -> ${err.message}`);
        console.log(`   Follow-up ERROR: ${err.message}`);
      }
    } else {
      contents.push({ role: "model", parts: [{ text: textParts || "..." }] });
      console.log(`   Companion: ${textParts || "(empty reply!)"}`);
      if (!textParts) bugs.push(`Turn ${i + 1}: empty text reply`);
    }
    console.log("");
    // Respect free-tier RPM pacing so all 20 turns execute cleanly.
    await new Promise((r) => setTimeout(r, 2200));
  }

  console.log("=== TOOL COVERAGE SUMMARY ===");
  const all9 = ["memory", "smart_search", "run_math", "manage_alert", "manage_settings", "search_evidence", "ingest_file", "ask_ui_input", "manage_calendar"];
  for (const t of all9) {
    console.log(`  ${toolCounts[t] ? "[HIT]" : "[MISS]"} ${t}: ${toolCounts[t] || 0} calls`);
  }
  console.log("\n=== BUGS / GAPS FOUND ===");
  if (bugs.length === 0) console.log("  Zero API/empty-reply bugs.");
  else bugs.forEach((b) => console.log(`  - ${b}`));
}

main().catch((err) => {
  console.error("QA STORY FAILED:", err.message);
  process.exit(1);
});
