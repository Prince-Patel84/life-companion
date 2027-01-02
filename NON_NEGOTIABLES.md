# NON_NEGOTIABLES.md — Hard Product, Trust & Security Invariants

Any document, design decision, or future code that violates any item below MUST be rejected.

1. **Private, Per-User Encrypted Life Database (Cloudflare D1 + User's Own Google Drive + Full Export/Wipe):**
   - Goals, daily logs, mood/energy, task Behavior Profiles, `nishkarsh`, and proofs live privately per Google-authenticated user (`user_id` isolation on Cloudflare D1, encrypted in transit & at rest). Uploaded documents & photos are **compressed and stored directly in each user's own Google Drive** (`drive.file` app-folder scope — no R2 needed). Zero selling of personal life data; **full export and wipe work anytime**.
2. **Whole-Life Pillars + Daily Focus Limit + Optional Proofs:**
   - Users can grow across **multiple life pillars** at once (e.g., Career, Health, Communication), combining finite **missions** (1 primary mission per pillar) and ongoing **habits**. Extra distracting ideas route to the **Idea Vault**.
   - At any moment, the companion serves **1 concrete 10-minute Brick** at a time. Marking a Brick `done` succeeds immediately with **no mandatory proof friction**; whenever the user naturally shares a result, link, photo, or voice note, it saves atomically to `proofs` and stacks onto the **Shipped Wall**.
3. **Zero Manual Forms (Auto-Tag + Reality Calibration):**
   - The AI silently infers task Behavior Profiles from natural voice/text. Actual behavior (time taken, skips, mood) overwrites initial guesses automatically.
4. **Grounded Wisdom With Quiet Receipts:**
   - Ground suggestions in **curated Jivan Vidya wisdom** (`kb/jivan_vidya_kb.json`) + **the user's own logged data** (`life.db` / `nishkarsh`). Separate internal provenance (`your_data`, `jivan_vidya`, `test_guess`) inside DB/logs and the **collapsible Activity Trace** (with clickable Shivir timestamp links) — **never** inside natural spoken/chat replies. *(Peer-reviewed science KB deferred post-MVP.)*
5. **Deterministic Early Anomaly Math:**
   - Burnout drift, deadline collisions, and avoidance loops are detected by **real statistical checks** on rolling local baselines — never unverified LLM guesswork.
6. **Zero Guilt / Warm Good-Day & Bad-Day Support:**
   - Never shame missed streaks. Shrink steps kindly on bad days using real past wins from the user's DB; push ambition on good days.
7. **Honest Clinical & Dual-Use Boundaries:**
   - Never pretend to be a licensed doctor, therapist, or financial advisor. Escalate serious health/crisis situations to real professionals. Never generate harmful or illegal step-by-step instructions.
8. **Voice-First (Push-to-Talk Default), Pure Natural Speech & Quiet Keyboard Fallback:**
   - Core experience runs cleanly on **mobile & laptop PWA** (mic, speaker, display) with **push-to-talk default** (saving free-tier Gemini Live quota and respecting silence) plus automatic **keyboard / Web Speech fallback** on `429`/quota errors or quiet environments.
   - **Always speak in pure, natural language** matching the user (e.g., natural Gujarati with zero mixed English, zero bullet lists, and zero spoken tags) — like a warm human speaker, never a dashboard read aloud.
