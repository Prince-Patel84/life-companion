# Product Design Document (PDD v1): Private Life & Execution Companion

- **Status:** Drafted (v1 — Spec Refinement & 1-Week MVP Build)
- **Product Concept:** A warm, voice-first, **private local AI Life & Execution Companion** whose North Star is to **help each person live their life to their fullest potential** — tracking daily life privately across life pillars, wearing the right coaching hat for each pillar, turning big goals into tiny 10-minute steps, catching anomalies *before* they hit, and helping you execute on both good days and bad days.
- **Core Problem Solved (The AI-Era Epidemic):** Today AI gives everyone 50 ideas and huge roadmaps in 10 seconds — leaving people with half-started folders, zero execution, and fake progress. People need a trusted companion that helps them **execute, recover from setbacks, and improve their real life**.
- **Primary Audience:** Students and builders from **any field** (CS, Electronics, Mechanical, non-tech) — starting with **2 real co-founders/dogfooders** using it daily on their own lives.
- **V1 Platform:** Software-first laptop/desktop app (mic, speaker, display + quiet keyboard fallback). Single local profile per device (no mandatory cloud account).

---

- **Core Loop:** **Universal Input (Gemini Live Voice + Text, Photo, Any Document — PDF/DOCX/Excel/CSV) → Thin Security/Math Floor + 8-Tool AI Belt → Collapsible Activity Receipt → Action / Brick / Tracker**.
- **Maximum AI + User Control (No Rigid Pre-Built Rules):** Code enforces *only* the non-negotiable security/trust floor (`NON_NEGOTIABLES.md`: local SQLCipher encryption, no raw SQL corruption, undo history, exact math tool, crisis/dual-use safety). All life workflows, pillars, trackers, alerts, and settings are **open and controlled dynamically by the AI and the user**.
- **Self-Evolving Design:** Instead of hardcoding every life scenario (calories, expenses, workouts, reading, job apps, promises), the AI uses **8 general-purpose tools** (`memory`, `smart_search`, `run_math`, `manage_alert`, `manage_settings`, `search_evidence`, `ingest_file`, `ask_ui_input`) over a local encrypted SQLCipher DB.
- **Voice-First With Seamless UI Pop-Ins:** Primary conversation runs over **Gemini Live** (real-time bidirectional audio). Whenever something is awkward or error-prone to speak (email, URL, exact number/amount, API key, file/photo drop), the AI triggers `ask_ui_input` to show **1 tiny inline input card** while **voice keeps flowing seamlessly**.
- **Trustworthy Activity Trace (Antigravity-style):** Every turn shows a compact, collapsible receipt (e.g., `Updated 3 things · 2s ▾`) expanding into 1-line tool actions (`Logged`, `Imported`, `Added`, `Math`, `Alert set`, `Searched`, `Asked UI`) with `[Your Data]` / `[Test / Guess]` tags and 1-tap `Undo` — never a noisy wall of text.

1. **Effortless Voice/Text Life-Log (Zero Forms):**
   - Just talk naturally (*"Woke up late, finished 2 lab questions, stuck on C part, due Friday"*).
   - No Notion templates or manual trackers.
2. **AI Auto-Tagged Task "Behavior Profile":**
   - Bare task titles (`"Do Lab 4"`) are blind data. The AI **silently infers** each task's profile from your sentence + history:
     - `effort_type` (deep work / creative / physical / light admin)
     - `cognitive_load` (low / medium / high)
     - `goal_link` (which big goal it advances, e.g., *Internship in X*)
     - `deadline` & urgency (hard vs. flexible)
     - `ambiguity` & initial `friction/emotion`
     - `proof_type` (what "done" physically looks like)
   - **Reality calibrates the guess:** Actual completion time, skips, time-of-day done, and 1-line mood notes overwrite AI guesses automatically. Users can override anytime with 1 sentence.
3. **Whole-Life Pillars + Pillar Playbooks + Idea Vault:**
   - Grow across **multiple life pillars** at once (Week 1 dogfood focus: *Career/Cybersecurity*, *Fitness/Health*, *English/Communication*), each with **1 primary mission + ongoing habits**.
   - Each pillar attaches a lightweight **Playbook** (role/tone, vetted sources, safety boundary, Brick & Proof style) so **1 core brain** dynamically acts as your fitness buddy, English speaking partner, career mentor, or friend.
   - Distracting shiny ideas go straight into the **Idea Vault** in 5 seconds; **right now**, the companion still serves **1 concrete 10-minute Brick** at a time.
4. **The "10-Minute Brick" Engine:**
   - No 12-week roadmaps. Serves **1 concrete 10-minute action** you can do *right now*.
   - Say/tap **`"Smaller"`** → cuts to a 2-minute starter. Say/tap **`"Stuck"`** → gives 1 surgical hint (never hijacks your project).
5. **Optional Proofs & Shipped Wall:**
   - Completing a Brick succeeds immediately with **no mandatory form/proof friction** (everyday habits like *"I did exercise"* just log cleanly). Whenever you naturally share a result (1-line note, link, screenshot, or quick voice note), it saves atomically to `proofs` and stacks onto your private **Shipped Wall**.

---

## 2. Trust, Research & Early Anomaly Detection

People stop trusting fluffy motivational bots in 3 days. Trust comes from **3 hard engineering pillars**:

1. **Evidence-Grounded Advice (Shows Its Receipt):**
   - Recommendations pull from a **curated, cited behavioral-science knowledge base** (implementation intentions, micro-habits, spaced repetition/FSRS, sleep/energy rhythms, cognitive load theory).
   - **3-Tag Separation:** Every claim is labeled `[Your Data]`, `[Research]` (with evidence strength), or `[Test / Guess]` — never blending vibes with facts.
   - **Hard Abstention & Retrieve-First Gate:** Never invent citations or give personalized advice on thin data — explicitly say *"not enough evidence yet"* until thresholds/sources are met.
   - Asking **`"Why?"`** gives a 1-line receipt separating **your data** from **research evidence**.
2. **Early Anomaly Detection (Real Math, Not LLM Guessing):**
   - Lightweight statistical checks run locally on rolling **7-day & 30-day baselines** (sleep, mood, energy, deep-work windows, skipped bricks, approaching deadlines).
   - **Week 1 detects 3 anomalies before disaster hits:**
     - **Burnout drift:** Sleep ↓ or mood/energy ↓ 3 days straight → suggests a lighter recovery day *before* collapse.
     - **Deadline collision:** Hard deadline ≤ 72h with 0 bricks laid → surfaces early while small steps still save it.
     - **Avoidance loop:** Same task skipped/postponed 2+ times → offers to shrink it to 2 minutes or unblock it.
3. **"Scientist of Your Own Life" (Honest Self-Correction):**
   - Every recommendation is a **5–7 day personal experiment**. If your data shows it didn't help, the companion **openly drops it** and tests another approach.
   - **Accuracy Tracking:** Logs hit/miss outcomes on its own experiments so it transparently remembers when *it* was wrong.
   - **Good-Day / Bad-Day Adaptation:** Pushes ambition on strong days; shrinks steps, pulls real past wins from your database, and offers zero-guilt warmth on bad days.

---

## 3. 1-Week Laptop MVP (Smallest Buildable Proof)

- **4 SQLCipher Tables Only:** `goals`, `tasks` (with Behavior Profile + actuals), `life_logs` (timestamped notes, mood 1–5, energy 1–5, sleep hrs), `proofs` (plus `idea_vault` flag/table).
- **7-Day Build Order:**
  - **Day 1:** Skeleton + SQLCipher DB (4 core tables) + CRUD.
  - **Day 2:** LLM Auto-Tagger (natural text/voice → Behavior Profile JSON + Idea Vault routing).
  - **Day 3:** 10-Min Brick + Proof Gate (`Smaller`, `Stuck`, `Done + Proof`).
  - **Day 4:** Clean 1-screen local UI (Active Mission, Brick, Proof, Shipped Wall, Vault).
  - **Day 5:** Voice input/output + keyboard fallback.
  - **Day 6:** 3 deterministic Anomaly Checks + cited `"Why?"` nudges + Good/Bad-Day tone.
  - **Day 7:** **Dogfood Day** — both co-builders use it on real college/life tasks and log friction.

### Deliberately Cut From Week 1
- No mobile app, no cloud sync, no login, no social feed/leaderboards, no webcam tracking, no complex 2D/3D avatar animations.

---

## 4. Safety, Privacy & Honesty Boundaries
- **100% Local Encrypted Personal DB (SQLCipher):** Your whole life stays strictly on *your* device — exportable and deletable anytime, zero mandatory cloud profile.
- **No Fake Clinical Advice:** Not a licensed doctor, therapist, or financial advisor. Escalates serious medical, mental-health crisis, or legal issues to real human professionals.
- **Dual-Use Safety:** Teaches constructive growth and safe engineering/life execution only.

---

## 5. Default Worldview Lens — Jivan Vidya (All Pillars)
- **Cross-Pillar Compass:** *Jivan Vidya / Madhyasth Darshan* is the **default lens across every pillar** (Career, Health, Communication, Relationships, Self) — framing goals, habits, friction, and daily Bricks around self-clarity, mutual trust, and balance rather than hustle or guilt.
- **Natural Dialogue Over Q&A (Conversation-First):** In voice conversations, the companion speaks like a warm, unhurried human (matching the user's language cleanly — e.g. **pure natural Gujarati**, no mixed English, no spoken tags or bullet lists). Every turn stays short (**2–4 sentences**), asks **1 reflective question first**, weaves in Shivir insights gradually after 1–2 turns so the user discovers it themselves (*svayam mein janch*), and surfaces a tiny daily step only when it fits naturally (never forcing a Brick on every turn).
- **Voice Pace & Cadence (`gemini-live-1`):** Tuned to Janakbhai's measured **`1.25×` YouTube pace (`~155–165 WPM`)** with crisp, natural phrasing (`એટલે`, `ઠીક છે ને?`, `વાત પહોંચે છે?`, `બોલો`, `હને`).
- **Grounded Local Source (Zero Made-Up Teachings):** Powered by the user's Gujarati *Jeevan Vidya Ratri Parichay Shivir* playlist (`PLdhOr7qp9L-s`, 11 videos) extracted via `youtube-transcript-api` into **curated, topic-complete** local concept cards with exact YouTube timestamp URLs. Reuses the existing `search_evidence` tool (no new tool needed).
- **Receipts Without Breaking Flow:** Spoken conversation stays completely human and tag-free; exact video timestamp references (e.g. `D3 · 01:05:01`) appear quietly in the collapsible Activity Trace / debug panel so trust stays auditable.
- **Honest Boundaries:** Never preaches, shames, or acts as a guru/therapist. Always invites the user to verify every idea in their own daily living.
