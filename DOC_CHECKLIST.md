# Master Document Checklist

Track progress as you (and your co-builder!) lock down the MVP specs one small chunk at a time.

| # | Document | Status | Notes |
|---|---|---|---|
| 00 | `docs/00_PDD_v1.md` | [x] Drafted | PDD v1: Gemini Live voice + universal inputs + 8-tool AI belt + collapsible trace + **Jivan Vidya Default Lens (Sec 5)** |
| 01 | `docs/01_MVP_DATABASE_AND_PROFILES.md` | [x] Drafted | SQLCipher + FTS5 + 4 core tables + `dynamic_tables`, `alerts`, `settings`, `change_log` (undo) |
| 02 | `docs/02_EXECUTION_AND_ANOMALY_ENGINE.md` | [x] Drafted | Pillars, Coach Bricks, Proof Gate, 3 Anomalies, Voice UX (Listen-Only, Pause Mode, Comeback, Activity Trace) |
| 03 | `docs/03_EVIDENCE_KB_AND_TRUST_RULES.md` | [x] Drafted | Curated science KB, 3-tag `"Why?"` receipts, Experiments + scope limits, Safety escalation |
| 04 | `docs/04_TECH_STACK_AND_7DAY_BUILD.md` | [x] Drafted | Python/FastAPI + Gemini Live (BYOK) + SQLCipher/FTS5 + 8-tool belt + Jivan Vidya KB curation & WebRTC notes (Sec 5) |

## Co-Builder Tip
Since **two of you** are contributing and dogfooding this together:
- Split cleanly by doc/slice (e.g., one owns **Data/Anomaly Math & DB**, one owns **UX/Voice/Evidence KB**).
- Keep the repo **single-source-of-truth** — discuss in small chunks, approve, then commit to `docs/`.
