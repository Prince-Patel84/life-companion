# NON_NEGOTIABLES.md — Hard Product, Trust & Security Invariants

Any document, design decision, or future code that violates any item below MUST be rejected.

1. **100% Local Encrypted Life Database (SQLCipher):**
   - Goals, daily logs, mood/energy, task Behavior Profiles, and proofs live encrypted locally on the user's device. Zero mandatory cloud storage or selling of personal life data.
2. **Whole-Life Pillars + Daily Focus Limit + Proof Gate (Anti-Fake-Progress):**
   - Users can grow across **multiple life pillars** at once (e.g., Career, Health, Communication), combining finite **missions** (1 primary mission per pillar) and ongoing **habits**. Extra distracting ideas route to the **Idea Vault**.
   - At any moment, the companion serves **1 concrete 10-minute Brick** at a time. Completing a Brick requires tiny real proof (text, link, photo, or voice note) — never hollow checkboxes.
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
8. **Voice-First, Pure Natural Speech & Quiet Keyboard Fallback:**
   - Core experience runs cleanly on laptop **mic, speaker, and display** (with typing fallback for quiet environments).
   - **Always speak in pure, natural language** matching the user (e.g., natural Gujarati with zero mixed English, zero bullet lists, and zero spoken tags) — like a warm human speaker, never a dashboard read aloud.
