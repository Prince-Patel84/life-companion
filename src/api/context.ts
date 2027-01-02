/**
 * Track B — Antigravity-inspired Context Manager & Rolling Compaction.
 *
 * Implements 3 production patterns without burning extra LLM quota per turn:
 * 1. Sliding window with pinned summary (never drops Turn 1 facts via bare `.slice(-8)`).
 * 2. Observation masking (keeps tool summaries compact, never stuffs raw JSON dumps).
 * 3. Token-budget guard tuned for mixed Gujarati + English text.
 */

import type { ChatTurn } from "./gemini.ts";

export interface ContextOptions {
  /** Number of latest turns kept verbatim. Defaults to 8. */
  recentWindowSize?: number;
  /** Soft token budget for total history + pinned summary. Defaults to 2400. */
  maxTokens?: number;
  /** Max characters retained inside the pinned rolling summary. Defaults to 1400. */
  maxSummaryChars?: number;
}

export interface CompactedContext {
  /** Static summary block prepended to system_instruction for prompt-cache stability. */
  summaryBlock: string;
  /** Verbatim recent turns kept in chronological order at the tail of the prompt. */
  recentTurns: ChatTurn[];
  /** Number of older turns folded into summaryBlock. */
  compactedCount: number;
  /** Conservative token estimate across summaryBlock + recentTurns. */
  estimatedTokens: number;
}

/**
 * Conservative token estimator safe for Gujarati (Indic scripts tokenize more
 * densely than ASCII English).
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  let score = 0;
  for (let i = 0; i < text.length; i++) {
    score += text.charCodeAt(i) > 127 ? 0.65 : 0.28;
  }
  return Math.ceil(score);
}

/** Observation masking: strips bulky inline JSON blobs/tool dumps from history turns. */
export function maskVerboseObservations(text: string): string {
  const cleaned = text
    .replace(/\{[\s\S]{180,}\}/g, "[tool result omitted for context budget]")
    .replace(/```[\s\S]{300,}```/g, "[large code block omitted]")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length > 600 ? `${cleaned.slice(0, 597)}...` : cleaned;
}

/** Extracts compact, human-readable fact bullets from older overflow turns. */
function buildRollingSummary(olderTurns: ChatTurn[], maxSummaryChars: number): string {
  if (olderTurns.length === 0) return "";

  const lines: string[] = [];
  for (const turn of olderTurns) {
    const masked = maskVerboseObservations(turn.text);
    if (!masked) continue;
    const prefix = turn.role === "user" ? "User" : "Companion";
    // Prioritize preserving user facts/constraints with slightly larger snippet budget.
    const cap = turn.role === "user" ? 180 : 90;
    const snippet = masked.length > cap ? `${masked.slice(0, cap - 3)}...` : masked;
    lines.push(`- ${prefix}: ${snippet}`);
  }

  // Keep the most essential head (Turn 1 anchors) + tail facts if exceeding budget.
  let joined = lines.join("\n");
  if (joined.length > maxSummaryChars && lines.length > 2) {
    const kept: string[] = [lines[0]];
    let remaining = maxSummaryChars - lines[0].length - 30;
    const tail: string[] = [];
    for (let i = lines.length - 1; i >= 1; i--) {
      if (lines[i].length + 1 <= remaining) {
        tail.unshift(lines[i]);
        remaining -= lines[i].length + 1;
      } else {
        break;
      }
    }
    kept.push("- (...earlier turns compacted...)");
    kept.push(...tail);
    joined = kept.join("\n");
  }

  return [
    "Pinned context summary from earlier turns in this conversation (preserve facts, names, dates, and open threads):",
    joined,
  ].join("\n");
}

export function compactConversationContext(
  history: ChatTurn[],
  options: ContextOptions = {},
): CompactedContext {
  const recentWindowSize = Math.max(2, options.recentWindowSize ?? 8);
  const maxTokens = Math.max(200, options.maxTokens ?? 2400);
  const maxSummaryChars = Math.max(200, options.maxSummaryChars ?? 1400);

  const sanitized: ChatTurn[] = history
    .filter((t) => t && (t.role === "user" || t.role === "model") && typeof t.text === "string" && t.text.trim())
    .map((t) => ({ role: t.role, text: maskVerboseObservations(t.text) }));

  // Start by splitting at recentWindowSize.
  let splitIdx = Math.max(0, sanitized.length - recentWindowSize);
  let older = sanitized.slice(0, splitIdx);
  let recent = sanitized.slice(splitIdx);

  let summaryBlock = buildRollingSummary(older, maxSummaryChars);
  let totalTokens =
    estimateTokens(summaryBlock) + recent.reduce((acc, t) => acc + estimateTokens(t.text), 0);

  // If still over budget, fold oldest verbatim turns into the summary one by one (keep at least 2 recent turns).
  while (totalTokens > maxTokens && recent.length > 2) {
    older.push(recent.shift()!);
    summaryBlock = buildRollingSummary(older, maxSummaryChars);
    totalTokens =
      estimateTokens(summaryBlock) + recent.reduce((acc, t) => acc + estimateTokens(t.text), 0);
  }

  return {
    summaryBlock,
    recentTurns: recent,
    compactedCount: older.length,
    estimatedTokens: totalTokens,
  };
}
