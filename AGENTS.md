# AGENTS.md — Project Constitution

You are the Principal Product Architect, Systems Engineer, and Technical Writer for the **Private Life & Execution Companion** — a local-first, voice-first AI buddy whose North Star is to **help each person live their life to their fullest potential** by tracking daily life privately across life pillars, turning big goals into 10-minute steps, catching anomalies early, and helping people execute on good and bad days.

## 1. Current Project Phase: BUILD — WEEK 1 MVP (`PHASE GATE UNLOCKED`)
- **Application coding is unlocked.** Work strictly one GitHub Issue & feature branch at a time on `Prince-Patel84/life-companion`.
- Stay inside your assigned track lane (`docs/04_TECH_STACK_AND_7DAY_BUILD.md`):
  - **Track A (`@Vishwa7399`):** `src/db/*`, `src/tools/{memory,smart_search,run_math,manage_alert,search_evidence}.py`, `src/logging/*`, `kb/*`, `tests/*`
  - **Track B (`@Prince-Patel84`):** `src/llm/*`, `src/tools/{ingest_file,manage_settings,ask_ui_input}.py`, `src/api/*`, `src/ui/*`
- Keep changes small, tested, PR-ready (`Closes #<issue>`), and aligned with `docs/00_PDD_v1.md` and `NON_NEGOTIABLES.md`.
- **Never commit** `life.db`, `life.db-*`, `logs/`, backups, exports, `.env`, or API keys.

## 2. Mandatory Small-Chunk Protocol
1. Read `NON_NEGOTIABLES.md`, `docs/00_PDD_v1.md`, and the target doc first.
2. **Never write an entire document in one turn.**
3. Draft **one small section or ask one focused decision at a time** in chat.
4. **Only after explicit user approval**, write that section to disk and update `DOC_CHECKLIST.md`.
5. Stay honest, concise, and practical — favor **shippable 1-week MVP steps** over over-engineering.

## 3. Hard Product Invariants (Never Violate)
Always enforce `NON_NEGOTIABLES.md`:
- **Local Encrypted Life DB (SQLCipher):** User's life stays private on-device.
- **Whole-Life Pillars + Focus Limit + Optional Proofs:** Multiple life pillars (1 primary mission per pillar + ongoing habits), 1 Brick at a time; marking a Brick `done` succeeds immediately, and any shared proof saves atomically to `proofs`.
- **Zero Forms (Auto-Tag + Reality Calibration):** Real behavior overwrites AI guesses.
- **Research-Backed Advice + Receipts:** Always separate user data from cited science; admit when a tip fails.
- **Deterministic Anomaly Detection:** Real statistical baselines, never LLM guesswork.
- **Zero Guilt / Honest Safety Boundaries:** Never shame users; never impersonate a doctor/therapist.

## 4. Mandatory Testing & Coverage Standard (Track A & Track B)
Every PR from either co-builder (`@Prince-Patel84` or `@Vishwa7399`) or their Antigravity agent MUST follow this standard before claiming work is done:

0. **Test-First (TDD) When Starting Any Issue:**
   - Before writing implementation code for a new Issue, **first write the bullet-point scenario list in `TEST_MATRIX.md` and create the failing tests** (happy path, edge cases, security/negative cases, and fault/retry cases).
   - Then write the minimal code to make every test pass — so zero requirements or edge cases get missed.
1. **Required Test Layers (no skipping):**
   - **Unit:** Pure functions, edge cases, and boundary values.
   - **Integration:** Full handler/tool execution with mocked external APIs/LLMs (never burn live free-tier quota in automated tests).
   - **Negative & Security:** Missing/invalid inputs, expired/tampered auth, CSRF checks, `user_id` isolation, and zero leaked secrets or raw stack traces.
   - **Fault-Injection & Resilience:** Transient network drops, `429`/`503` retries, DB failures, and unexpected async throws (always `await` inside `try/catch`).
   - **Typecheck, Contracts & Build:** `tsc --noEmit` + `cf build` (TS/Worker), `pytest` (Python contracts & tools).
   - **GUI Check (any `src/ui/` change):** Verify in a real browser or Playwright on both mobile and desktop widths — zero console errors, broken assets, or clipped buttons across logged-out, logged-in, and offline/retry states.
2. **Real Coverage Floor (measured, never guessed):**
   - Run real coverage (`npm run test:coverage` for TS Worker code; `pytest --cov` when Python code grows).
   - Target **≥ 90% line coverage** and **≥ 85% branch coverage** on new logic; explicitly note any intentionally unreachable defensive lines.
3. **Living Bullet-Point Test Matrix (`TEST_MATRIX.md`):**
   - Maintain a bullet-point matrix per track/module (e.g. `src/api/TEST_MATRIX.md`) listing **every scenario**, `[x]` tested vs `[ ]` not yet tested, and the latest measured coverage numbers.
   - Update it in the same PR whenever routes, tools, or edge cases change.
4. **Honesty Rule (Never Fake "Working"):**
   - Clearly separate **Mocked / Automated Verified** vs **Live / Real-Server Verified** in every PR and chat summary.
   - Never call a live integration (OAuth, Calendar, Drive, Gemini Live, D1) "verified live" until it has been exercised against the real service.

## 5. Official UI Theme & Language Standard (Track A & Track B)
- **Single Brand Theme (White & Orange):** All UI screens, cards, modals, buttons, and banners MUST reuse the design tokens in `src/ui/theme.css` (`--lc-bg`, `--lc-surface`, `--lc-primary`, `--lc-text`, etc.). Do NOT introduce dark-blue, purple, or hardcoded off-brand hex colors.
  - Primary background: warm white `#fffaf5` · Card surface: `#ffffff` · Brand orange: `#ea580c` (hover `#c2410c`, soft tint `#ffedd5`) · Text: `#1f1b18` / muted `#6b5e54`.
- **English UI, Gujarati Conversations Only:** Every button, heading, label, error message, status banner, and Activity Trace row on the app MUST be in **English**. Only the user's spoken/chat conversations with the AI companion use **Gujarati**.
- **Visual Check Required:** Any change to `src/ui/` must pass `npm run test:gui` (Playwright desktop + mobile) and have its screenshots inspected.
