# 02 — Execution Loop & Early Anomaly Engine

> **Status:** Drafted (Sections 1–5 drafted)

## Sections to Draft & Review
1. [x] **Whole-Life Pillars, Pillar Playbooks & Idea Vault Routing**
2. [x] **10-Minute Brick Generator (`Smaller` / `Stuck` Rules)**
3. [x] **Optional Proofs & Shipped Wall Mechanics**
4. [x] **3 Deterministic Anomaly Detectors** (Burnout Drift, Deadline Collision, Avoidance Loop)
5. [x] **Good-Day / Normal-Day / Bad-Day Adaptation Tone**

---

## 1. Whole-Life Pillars, Pillar Playbooks & Idea Vault Routing

- **Multiple Pillars, Zero Overwhelm:**
  - You can grow across several areas of life at once — Week 1 focuses on your 3 core pillars: **Career/Cybersecurity**, **Health/Fitness**, and **Communication/English**.
  - Inside each pillar, you get **1 primary active mission** (big goal) + **ongoing daily habits**.
  - Trying to add a *second* big mission inside the same pillar (e.g., *"Learn Rust"* while *"Get Cyber Internship"* is already active under Career) triggers a gentle check: *"Park this in your Idea Vault, or swap it in for your current Career mission?"*

- **Pillar Playbooks (1 Core Brain, Many Hats):**
  - Instead of building separate bots, each pillar attaches a small **Playbook** that tells the companion how to act in that moment:
    - **Career / Cybersecurity:** Mentor tone, technical/lab proofs (notes, commands, writeups), honest reminder not to impersonate a hiring manager or teach illegal hacking.
    - **Health / Fitness:** Encouraging fitness buddy tone, physical proofs (timer, reps, short note), strict boundary: *coach habits & consistency — never diagnose injuries or replace a doctor/physio.*
    - **Communication / English:** Patient conversation-partner tone, audio/text speaking proofs (1–2 min recorded answer or rewritten sentence), gentle feedback without shaming accents or grammar.

- **Fast Idea Vault (5-Second Brain Parking):**
  - Whenever a distracting "shiny idea" pops up (*"Maybe I should start a YouTube channel"*), the companion parks it straight into `tasks` or `goals` with `status = 'vault'` — so your brain relaxes without derailing what you're doing **right now**.
  - **One rule for the moment:** No matter how many pillars you have, the companion **only puts 1 concrete 10-minute Brick in front of you at a time**.

---

## 2. 10-Minute Brick Generator (`Smaller` / `Stuck` Rules)

Whenever you ask *"What should I do right now?"* (or start a session), the Brick Engine picks **1 concrete 10-minute action** using a simple priority order. *(Core identity: **Life Manager & Growth Companion — NOT a Doer AI**.)*

1. **How It Picks the Next Brick (Simple Daily Planning):**
   - **#1 Hard deadline soon** (`due_at` within 72 hours, `deadline_type = 'hard'`).
   - **#2 Active anomaly nudge** (e.g., an avoided task or recovery brick on a low-energy day).
   - **#3 Pillar balance** (rotates across your active pillars so you don't grind Career 100% and neglect Health or English for a week).
   - **#4 Energy match** (uses your latest `life_logs` energy + calibrated `best_window` once you have 3+ completions — high-focus work when sharp, light admin/habits when tired).
   - *(Future-ready: external todos/calendars like Todoist or Google Calendar can later plug straight into the same `tasks` table without changing this engine.)*

2. **What Makes a Valid Brick:**
   - Must be **startable right now** in ~10 minutes, with a clear physical ending (e.g., *"Solve part A of Lab 4 and paste the output"*, **not** *"Work on Lab 4"*).
   - Must declare its **expected proof** up front (`text`, `link`, `image`, or `voice`).

3. **`"Smaller"` Button / Voice Command (2-Minute Starter):**
   - Cuts the current Brick into a **2-minute frictionless opener** so momentum beats procrastination.
   - *Example:* *"Record a 2-minute English answer"* → *"Say 2 sentences out loud introducing yourself."*

4. **`"Stuck"` Button / Voice Command (Coach, Never Doer):**
   - Unblocks *your* thinking with **1 short question or tiny pointer** (e.g., *"Which exact line in Lab 4 broke?"* or *"Want to explain the idea in 1 rough sentence first?"*).
   - **Hard rule: never does the work for you.** It won't write your code, solve your lab, or draft your assignment — keeping *you* in the driver's seat.
   - After 2 consecutive `"Stuck"` requests on the same Brick, asks honestly if you want to **shrink it**, **switch to a lighter pillar**, or **park it** until energy recovers.

---

## 3. Optional Proofs & Shipped Wall Mechanics

- **Zero Friction, Honest Shipped Wall:**
  - Marking a task/Brick `done` **always succeeds immediately** without blocking on proof (agreed on Issue #4 so everyday habits stay effortless). Whenever the user naturally shares **1 tiny piece of proof**, it saves to the `proofs` table inside the same DB transaction:
    - **`text`:** 1-line outcome (e.g., *"Finished 20 push-ups + 10-min walk"* or *"Solved Lab 4 Part A"*).
    - **`link`:** URL / commit / doc link.
    - **`image`:** Quick screenshot or photo path (stored locally, never uploaded).
    - **`voice`:** Short voice note summary (great for **English speaking** practice!).
- **Actual Time Capture (Zero-Nag):**
  - When submitting proof, optionally log `actual_minutes` (defaults to the timer if used, or 1 quick tap like `10 / 20 / 30m`) — this quietly powers **Reality Calibration**.
- **Honor System, Zero Spyware:**
  - No webcam tracking, no keylogging, no creepy screenshots. Optional proofs exist to **capture wins for your own Shipped Wall** — never to police you.
- **The Shipped Wall (Your Private Evidence Bank):**
  - Every completed Brick stacks onto a clean, chronological **Shipped Wall** grouped by **Life Pillar** (*Career*, *Health*, *Communication*).
  - On **bad days**, the companion pulls **real past wins** straight from your Shipped Wall (*"Last Tuesday you felt exhausted too and still shipped 1 English voice note + a 10-min walk."*).

---

## 4. 3 Deterministic Anomaly Detectors (Early Warnings)

These checks run locally every time you open the app or log an entry. They **never hallucinate** — if there isn't enough logged data yet, they stay quiet (**Hard Abstention**).

1. **Burnout Drift (Catch exhaustion *before* you crash — Meaningful Margin)**
   - **Baseline requirement:** Needs **≥ 5 days** of logs first to know your normal range.
   - **When it triggers (3 days in a row):**
     - Sleep down **≥ 0.75h** below your rolling baseline, **OR**
     - Mood/energy down **≥ 1 point** below your rolling baseline (or sitting at **≤ 2/5**).
   - **Action:** Show `[Your Data]` exact numbers and suggest a lighter recovery day (shrink Bricks to 2-min habits or protect rest). *Never diagnoses medical conditions.*

2. **Deadline Collision (Catch crunch time while it's still fixable)**
   - **When it triggers:** Any open task has a **`hard` deadline ≤ 72h away** AND either **0 Bricks done** *OR* total logged `actual_minutes` is **under 50%** of the estimated work.
   - **Action:** Show `[Your Data]` exact task + hours left, and surface it as **Brick #1 right now**.

3. **Avoidance Loop & Quiet Pillar (Spot stuck patterns without shaming)**
   - **Skipped task:** Same task skipped/postponed **2+ times** (`skip_count >= 2`) → offer 3 guilt-free choices: **Shrink to 2 min**, **1 `"Stuck"` hint**, or **Park/drop honestly**.
   - **Quiet pillar:** Any active life pillar with **0 completed Bricks for 5+ days** → send one gentle nudge (*"English has been quiet for 5 days — want a 2-minute speaking prompt today?"*).

- **Severity Ranking (1 Top Alert at a Time):**
  - Show only the #1 most helpful banner: **`Urgent`** (Hard deadline ≤ 24h) → **`Warning`** (Burnout Drift or deadline 24–72h) → **`Gentle Nudge`** (Avoidance Loop or Quiet Pillar).
  - **Anti-spam:** Max 1 alert per check per day, with a 24-hour snooze on any alert.

---

## 5. Good-Day / Normal-Day / Bad-Day Adaptation Tone

The companion adjusts **how it pushes you** and **how it talks** based on your latest `life_logs` (`mood`, `energy`, `sleep_hours`) — **and** lets you override the mode anytime with one sentence (*"Today is a bad day"* or *"I'm feeling unstoppable"*).

| Day Mode | Simple Signal | Brick Sizing | Tone & Behavior |
|---|---|---|---|
| **Good Day** | Energy/mood **4–5** & solid sleep (no active Burnout Drift) | Standard **10–15 min Bricks**; optionally offers 1 **stretch Brick** right after a win. | Direct, ambitious, energizing (*"You're sharp today — want to tackle the hardest Lab 4 part while you have momentum?"*). |
| **Normal Day** | Energy/mood **3** (or no log yet today) | Standard **10-min Bricks**, balanced across pillars. | Calm, clear, practical — 1 step at a time, zero hype. |
| **Bad Day** | Energy/mood **1–2**, poor sleep, **or** active Burnout Drift | Auto-shrinks to **2-minute starters** or 1 gentle recovery habit (walk, water, rest). | Warm, **zero guilt**, never mentions broken streaks. Pulls **real past wins** from your **Shipped Wall** (*"Last Tuesday felt heavy too, and you still shipped a 2-min English note."*). |

- **Hard Tone Rules (All Days):**
  - **Zero guilt, ever:** Never scold missed days, broken streaks, or skipped Bricks.
  - **No fake therapy:** Supportive like a grounded friend — if a user signals a serious mental-health crisis, self-harm, or medical emergency, drop coaching mode immediately and point them kindly to real human help / professionals.

---

## 6. Real-Life Voice UX & Edge-Case Rules

1. **Multi-Intent Capture (One Breath, Many Actions):**
   - A single rambling utterance (e.g., *"Slept at 3am, had 2 parathas, Lab 4 due Friday, cool app idea, feeling awful"*) may call **multiple tools** in one turn (`memory` for `life_logs` + `food_log` + `tasks` + `vault`).
2. **Listen-Only Route (First-Class Emotional Respect — Never Over-Brickify):**
   - When the user is venting or asks *"બસ સાંભળો"* / *"just listen"*, switch immediately to warm presence: log mood lightly if appropriate, and serve **zero advice, zero Bricks, and zero Proof Gate** until they ask.
3. **One-Off Errands (`life_ops`):**
   - Everyday maintenance (*"Bike broke down"*, *"Pay rent"*) doesn't need a Career/Health/English mission — store cleanly under `life_ops` or a dynamic tracker.
4. **Pause / Life-Event Mode (Middle Ground Between Bad Day & Crisis):**
   - For illness, travel, family emergencies, grief, or exam week, voice command (*"Pause goals till Monday — sick"*) sets `pause_mode` in `settings`. Freezes anomaly alerts, quiet-pillar nudges, and active experiment grading so baselines aren't corrupted.
5. **Comeback Rule (3+ Silent Days):**
   - When a user returns after 3+ days away, greet warmly with **zero guilt**, hide stale alerts until asked, and offer 1 easy way to start or just talk.
6. **1-Button Voice Loop + Collapsible Activity Trace (Antigravity-Style):**
   - No chat-box wall or confirmation forms. User speaks → AI calls tools silently → speaks **1 brief reply** + displays a compact collapsible strip:
     - Collapsed: **`Updated 3 things · 2s ▾`**
     - Expanded: 1-line chips (`Logged`, `Added`, `Math`, `Alert set`, `Searched`) with `your_data` / `jivan_vidya` / `test_guess` internal tags, clickable Shivir timestamp links, subtle counts (`+550 kcal`), and 1-tap **`Undo`** on changes.
7. **Natural Catch-Up Check-In (Never Exam-Style Questions):**
   - Never grill the user with awkward self-reflection prompts like *"Where did you feel peace vs. non-acceptance today?"*.
   - Instead, open warmly from where you last left off: ***"બોલો, જ્યાંથી આપણે છેલ્લે વાત કરી હતી ત્યાંથી અત્યાર સુધી દિવસમાં શું શું થયું?"*** (*"Tell me what happened in your day from morning / last time until now."*). The AI quietly listens and notices mood, friction, breakthroughs, and tasks on its own.
8. **Personal *Nishkarsh* (`નિષ્કર્ષ`) Memory:**
   - Whenever the user arrives at a genuine realization in conversation, save it in `nishkarsh` in their own words. Weeks later, when a similar tension returns, gently remind them of **their own past insight** — helping them remember *who they are becoming*, not just their to-do list.
9. **Gentle People Context (Zero Creepy Profiling):**
   - Optional `person` tag on `nishkarsh` remembers light, respectful relationship context (*e.g., what helped last time*) so the user never has to repeat their whole family/team story from scratch.
10. **Zero Cold Starts (`last_thread` Checkpoint):**
    - Save 3 tiny fields in `settings` (`last_talked_at`, `last_topic_summary`, `open_thread`) at the end of each conversation so the next greeting picks up naturally (*"ગઈકાલે આપણે પપ્પા વાળી વાત પર અટક્યા હતા — આજે સવારે કેવું રહ્યું?"*) instead of a robotic *"How can I help you?"*.
11. **5-Line Weekly *"Mirror Story"* (Zero Charts, Zero Grades):**
    - Once a week (only when invited), weave the user's own `life_logs`, `proofs`, and `nishkarsh` into one short, warm Gujarati story: what they actually shipped, one moment they handled better than before, and one *nishkarsh* worth carrying forward.
12. **Give First, Ask Little (Zero-Form First 60 Seconds):**
    - Never open with a checklist, mention "forms/pressure", or jump straight into *"what's going on?"*. Lead with genuine warmth, calm presence, and a small relatable thought first — then leave one soft open door (*"નમસ્તે! કેમ છો? આજે આપણે બસ બે મિત્રો જેમ શાંતિથી વાત કરવા બેઠા છીએ. તમારું મન થાય ત્યારે કોઈ પણ નાની-મોટી વાતથી શરૂ કરીએ."*).
13. **Echo the User's Exact Words on Hard Days:**
    - Preserve verbatim phrasing in `life_logs` and `nishkarsh` so on heavy days the companion can gently mirror the user's *own* past words and strength back to them instead of generic AI summaries.

---

## 7. v1.5 / Beloved Features Backlog (Kept Out of Week 1 Code Scope)

Capture what makes people genuinely *fall in love* with the companion once the Week 1 MVP ships:

- **Invisible Growth Mirror ("What Already Changed"):** Surface quiet, real proof of inner growth over weeks (e.g., *"Last month this upset you for two days — today you found calm in 10 minutes"*). Zero badges or confetti.
- **Respecting Silence (*એક મિનિટ વિચારવા દે*):** Stay peacefully quiet when the user pauses to think — never interrupt with *"Are you still there?"*.
- **Neutral Replay (*દ્રષ્ટા*):** After a heated rant, calmly replay the moment as a tiny, neutral 3-line story so the user sees the knot from outside.
- **Walk in Their Shoes:** During relationship friction, gently explore what the other person might be fearing or protecting — turning anger (`વિરોધ`) into clarity (`સમજ`).
- **Your Own "6 Months Later" Check:** Grounded in past `nishkarsh`, softly reflect how the person they want to become would view today's choice.
- **Peace vs. Drain Map:** Quietly learn which people, habits, and hours leave the user *lighter* (`શાંતિ`) vs. *heavy* (`ભાર`), beyond bare `1–5` mood numbers.
- **Gentle Contradiction Catch (Blind-Spot Mirror):** Once a month, lovingly surface *one* mismatch between the user's stated values (`goals`/`nishkarsh`) and their actual lived week — zero guilt, just honest clarity.
- **Gratitude Receipt (`કૃતજ્ઞતા`):** Quietly remember who showed up during tough weeks (family, friends, teammate) and occasionally remind the user who enriched their life.
- **One Question to Carry:** Sometimes offer one quiet reflective question to carry through the day instead of a 10-minute task — zero checkbox, pure inner clarity.
