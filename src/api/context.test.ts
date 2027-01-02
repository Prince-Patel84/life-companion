import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { compactConversationContext, estimateTokens, maskVerboseObservations } from "./context.ts";
import type { ChatTurn } from "./gemini.ts";

describe("context.ts — Antigravity-style context compaction", () => {
  it("estimates Gujarati text more conservatively than ASCII English", () => {
    const en = estimateTokens("hello world");
    const gu = estimateTokens("નમસ્તે મિત્ર");
    assert.ok(en > 0);
    assert.ok(gu > en);
    assert.equal(estimateTokens(""), 0);
  });

  it("masks bulky inline JSON blobs and huge code blocks without dropping user text", () => {
    const hugeJson = JSON.stringify({ data: "x".repeat(260) });
    const masked = maskVerboseObservations(`User asked: ${hugeJson} please remember Friday.`);
    assert.ok(masked.includes("[tool result omitted for context budget]"));
    assert.ok(masked.includes("please remember Friday."));
  });

  it("keeps short conversations verbatim with zero summary overhead", () => {
    const history: ChatTurn[] = [
      { role: "user", text: "મારું નામ આરવ છે." },
      { role: "model", text: "નમસ્તે આરવ!" },
    ];
    const out = compactConversationContext(history, { recentWindowSize: 8 });
    assert.equal(out.compactedCount, 0);
    assert.equal(out.summaryBlock, "");
    assert.equal(out.recentTurns.length, 2);
  });

  it("folds older turns into pinned summary while preserving Turn 1 facts and latest turns", () => {
    const history: ChatTurn[] = [
      { role: "user", text: "મારું નામ આરવ છે અને શુક્રવારે લેબ 4 સબમિટ કરવાની છે." },
      { role: "model", text: "સમજાઈ ગયું આરવ." },
      ...Array.from({ length: 10 }, (_, i) => ({
        role: (i % 2 === 0 ? "user" : "model") as "user" | "model",
        text: `Follow up turn ${i + 1} about daily routine and energy levels.`,
      })),
    ];

    const out = compactConversationContext(history, { recentWindowSize: 6 });
    assert.equal(out.compactedCount, 6);
    assert.equal(out.recentTurns.length, 6);
    assert.ok(out.summaryBlock.includes("આરવ"));
    assert.ok(out.summaryBlock.includes("લેબ 4"));
    assert.ok(out.recentTurns[out.recentTurns.length - 1].text.includes("Follow up turn 10"));
  });

  it("enforces strict token budget by folding oldest recent turns when history is huge", () => {
    const history: ChatTurn[] = Array.from({ length: 14 }, (_, i) => ({
      role: (i % 2 === 0 ? "user" : "model") as "user" | "model",
      text: `Long message ${i + 1}: ` + "ગુજરાતી વાતચીત ".repeat(20),
    }));

    const out = compactConversationContext(history, { recentWindowSize: 10, maxTokens: 350, maxSummaryChars: 500 });
    assert.ok(out.recentTurns.length >= 2);
    assert.ok(out.compactedCount > 4);
    assert.ok(out.summaryBlock.includes("(...earlier turns compacted...)"));
  });
});
