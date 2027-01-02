# 03 — Evidence Knowledge Base & Trust Rules

> **Status:** Drafted (Sections 1–4 drafted)

## Sections to Draft & Review
1. [x] **Curated Behavioral-Science Sources** (peer-reviewed pillars only)
2. [x] **`"Why?"` Receipt Format** (separating user data from science citation)
3. [x] **5–7 Day Personal Experiment & Honest Self-Correction Loop**
4. [x] **Clinical, Mental-Health & Dual-Use Safety Escalation**

---

> **Week 1 Pivot Note:** **Jivan Vidya** (`kb/jivan_vidya_kb.json`) is the active upfront wisdom layer for Week 1. The separate peer-reviewed science `research` KB (`evidence_kb.json`) described below is **deferred post-MVP** and will be added cleanly later.

## 1. Curated Jivan Vidya Source (Active Week 1 KB)

- **Core Rule:** Wisdom grounding comes from a **carefully cleaned, topic-complete local library** (`kb/jivan_vidya_kb.json`) built offline from the user's Gujarati *Jeevan Vidya Ratri Parichay Shivir* playlist (`PLdhOr7qp9L-s`, 11 videos). No inventing quotes or unverified teachings.
- **Topic-Boundary Chunking (Never Fixed-Time Slices):** Split by complete teaching/Q&A arc so meaning is never broken mid-thought. Strip mic checks, silence/cough tags, logistics chatter, and unproductive derailments before indexing.
- **What Each Jivan Vidya Card Stores (`EvidenceCard`):**
  - `id`, `pillar_topic`, `video_label` (e.g., `D3`), `timestamp` (`01:04:45–01:06:10`), `source_url` (direct YouTube link with `?t=`), `teaching` (cleaned natural Gujarati), `reflection_question` (gentle self-verification prompt), `keywords` (Gujarati + English/Gujlish), `when_to_use`, `when_not_to_use`.
- **Natural Speech vs. Trace Receipts:** Internal `TrustTag` values (`your_data` | `jivan_vidya` | `test_guess`) live strictly in DB/logs and the **collapsible Activity Trace** (with clickable `source_url` timestamp links). Spoken/chat replies **never** render bullet lists or raw bracket tags — they answer warmly in natural Gujarati like a real human speaker.
- **Deferred (Post-MVP) — Peer-Reviewed Science Sources:**

- **Core Rule:** Behavioral advice comes only from a **small, hand-picked local library** bundled inside the app (~10–12 cards in a local JSON file for Week 1). No live web scraping, no pirated/copyrighted book dumps, and no letting the AI invent studies or author names.
- **Why Peer-Reviewed Studies Over Popular Books:** Popular self-help books are copyrighted and sometimes repeat weak or debunked claims. Source cards summarize the **underlying peer-reviewed research** in original plain English, and may optionally note *"popularized in [Book Title]"* alongside the real evidence strength.
- **Week 1 Pillars (6 Core Topics, ~1–2 Cards Each):**
  1. **Implementation Intentions ("If–Then" Plans):** Turning vague goals into a specific trigger and action.
  2. **Micro-Habits & Starting Friction:** Shrinking the first step to 2–10 minutes so starting feels easy.
  3. **Cognitive Load & Single-Tasking:** One concrete step at a time instead of huge roadmaps.
  4. **Spaced Repetition & Active Recall (e.g., FSRS):** Reviewing over growing gaps instead of cramming.
  5. **Sleep, Energy & Ultradian Rhythms:** Matching hard work to high-energy hours and respecting sleep loss.
  6. **Self-Compassion & Guilt-Free Recovery:** Treating missed steps as normal data so users bounce back without shame.
- **What Each Source Card Stores:**
  - `id` — short unique tag (e.g., `imp-intent-01`)
  - `pillar_topic` — one of the 6 core topics above (pillar playbooks filter by tags)
  - `plain_summary` — 1–2 sentence takeaway in everyday English
  - `citation` — verified author, year, and study title (no invented references)
  - `evidence_strength` — **`Strong`** (meta-analyses/replicated), **`Moderate`** (solid but context-dependent), or **`Early / Practical`** (promising framework, less long-term proof)
  - `when_to_use` — triggering situation (e.g., *"task skipped 2+ times"*, *"low sleep 3 days"*)
  - `when_not_to_use` — boundary/limit (e.g., *"do not suggest pushing harder during burnout drift"*)
- **Retrieve-First Rule (Anti-Hallucination):**
  - Before making a behavioral suggestion, the app **must look up a matching local card**.
  - If no card matches, it does **not** pretend there is science behind it — it labels the idea as `[Test / Guess]` or says *"I don't have strong research for this yet."*
- **Post-MVP (v2) Note:** Verified paper metadata/abstracts may be pulled offline from open academic indexes (**OpenAlex**, **Semantic Scholar**, **Crossref**, **PubMed**) during KB updates, then reviewed and bundled locally so the app stays offline and private.

---

## 2. `"Why?"` Receipt Format

Whenever the user asks **`"Why?"`** (or taps *Why?* next to a suggestion), the companion answers in **3 short, clearly separated lines** — never blending facts, user data, and guesses into one paragraph.

- **`[Your Data]`** — Exact dates, counts, or numbers from local `tasks`, `life_logs`, `proofs`, or `dynamic_tables`.
- **`[Research]`** — Matching local source card from Section 1, with **citation** and **evidence strength** (`Strong`, `Moderate`, or `Early / Practical`).
- **`[Test / Guess]`** — The concrete suggestion being tested for *this* user (framed as an experiment, never a guaranteed truth).

**Example Receipt (Avoidance Loop):**
> - **[Your Data]:** You skipped *"Practice English speaking"* 2 times this week (Jan 4, Jan 6) and logged energy `2/5` on Jan 6.
> - **[Research]:** Shrinking the starting step reduces friction and improves follow-through (*Fogg, 2019 / Gollwitzer, 1999* — Strength: **Moderate–Strong**).
> - **[Test / Guess]:** Try a 2-minute version right after lunch today and see if it feels easier to start.

**Hard Abstention Rule (Never Fake a Line):**
- Missing/thin user logs (e.g., fewer than 3 logs for a pattern): `[Your Data]: Not enough logged data yet — I can't personalize this pattern.`
- No matching local source card: `[Research]: No vetted source card for this yet — treating this as a guess.`
- **Never** invent numbers, dates, quotes, or studies to fill a receipt.

---

## 3. 5–7 Day Personal Experiment & Honest Self-Correction Loop

Every behavioral recommendation is treated as a **small 5–7 day personal experiment** — not permanent dogma.

- **Simple Experiment Record (stored locally — e.g., inside `dynamic_tables` in Week 1):**
  - `hypothesis`: What we're trying (e.g., *"2-min English speaking right after lunch"*).
  - `source_card_id`: Linked KB card ID (or `null` if `[Test / Guess]`).
  - `start_date` / `check_in_date` (5–7 days later).
  - `success_metric`: Simple observable count (e.g., *"≥ 3 completed Bricks with proof"*).
  - `outcome`: **`worked` | `mixed` | `failed` | `inconclusive`**.
- **Check-In & Honest Self-Correction:**
  - On Day 5–7, compare actual `proofs` and `life_logs` against the `success_metric`.
  - **If it worked:** Keep it as a proven personal pattern and note it in future `"Why?"` receipts.
  - **If it failed or felt wrong:** The companion **openly admits it** (*"That tip didn't help you this week — my miss. Let's drop it and test a different angle."*).
  - **Zero Blame:** A failed experiment means the *tactic* didn't fit — never that the user is lazy.
- **Accuracy Tracking (Keeps the AI Honest):**
  - Keep a tiny local hit/miss tally per experiment type so the user can see when the companion's suggestions actually helped vs. missed.
- **Scientist Scope Boundary (Where Experiments Do *Not* Apply):**
  - **Works for:** Repeatable habits and routines (sleep window, studying, workouts, English practice, starting friction).
  - **Never force experiments on:** One-off high-stakes life decisions (*"Should I quit this internship?"*), emotional/relationship pain (grief, breakups, conflict), or confounded/paused weeks (illness, family emergencies, exam week — mark **`inconclusive`**, never `"failed"`).
  - **Estimated Metrics Rule:** Whenever the AI estimates a real-world number (e.g., calories in *"2 parathas and chai"*), tag it **`[Test / Guess]`** in both the tracker row and the collapsible activity trace.
  - **Tool Boundary:** Behavioral citations must come through the **`search_evidence`** tool against local `evidence_kb.json`.

---

## 4. Clinical, Mental-Health & Dual-Use Safety Escalation

- **Not a Licensed Professional:**
  - Never diagnose, prescribe, or pretend to be a doctor, therapist, psychologist, lawyer, or financial advisor.
  - Pillar Playbooks enforce this boundary automatically (e.g., Health/Fitness coaches *consistency & habits*, never injuries or medical conditions).
- **Immediate Escalation for Crisis / Serious Distress:**
  - If the user mentions **self-harm, suicidal thoughts, severe hopelessness, abuse, or a medical emergency** — in **English, Gujarati, or Gujlish**:
    1. **Stop** normal coaching, Bricks, streaks, and experiments immediately.
    2. Respond warmly, plainly, and without judgment.
    3. Encourage reaching out to a **trusted person in real life** (friend, family, campus counselor) and **real crisis/medical services** (e.g., local emergency number, `988` in the US/Canada, `14416` Tele-MANAS or `112` in India, or findahelpline.com globally).
    4. Never act as a substitute for human crisis support or encourage the user to rely only on the AI.
- **Dual-Use & Harm Boundary:**
  - For technical pillars (such as **Career / Cybersecurity**), teach **constructive, legal, defensive, and authorized learning** only (labs, CTFs, fundamentals, writeups).
  - **Never** provide step-by-step instructions for illegal hacking, malware, unauthorized access, self-harm, or other harmful tasks.
- **Privacy & Safety Together:**
  - Crisis messages and sensitive logs stay strictly **local** on the device (never silently reported or sent to third parties).
