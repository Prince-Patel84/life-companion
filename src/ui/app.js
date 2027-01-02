import { connectLiveWebRTC } from "./live.js";

const CALM_RETRY_MSG = "One moment, reconnecting gently...";
const CALM_QUOTA_MSG =
  "Voice quota reached for now. You can keep chatting calmly with keyboard or dictation.";

const banner = document.getElementById("status-banner");
const bannerOut = document.getElementById("status-banner-out");
const signedOutView = document.getElementById("signed-out-view");
const signedInView = document.getElementById("signed-in-view");
const userName = document.getElementById("user-name");
const userEmail = document.getElementById("user-email");
const userAvatar = document.getElementById("user-avatar");
const avatarFallback = document.getElementById("avatar-fallback");
const dbStatus = document.getElementById("db-status");
const logoutBtn = document.getElementById("logout-btn");
const accountToggle = document.getElementById("account-toggle");
const accountPopover = document.getElementById("account-popover");
const emptyState = document.getElementById("empty-state");
const threadEl = document.getElementById("thread");

const pttBtn = document.getElementById("ptt-btn");
const voiceStateEl = document.getElementById("voice-state");
const liveAudio = document.getElementById("live-audio");
const liveOpenBtn = document.getElementById("live-open-btn");
const liveOverlay = document.getElementById("live-overlay");
const liveOverlayState = document.getElementById("live-overlay-state");
const liveOrbBtn = document.getElementById("live-orb-btn");
const liveCaption = document.getElementById("live-caption");
const liveCloseBtn = document.getElementById("live-close-btn");
const micLiveDot = document.getElementById("mic-live-dot");

function triggerHaptic(pattern = 15) {
  try {
    if ("vibrate" in navigator) navigator.vibrate(pattern);
  } catch {
    // Ignore on browsers that block vibration.
  }
}

const replyCard = document.getElementById("reply-card");
const replyText = document.getElementById("reply-text");

const tracePanel = document.getElementById("trace-panel");
const traceToggle = document.getElementById("trace-toggle");
const traceSummary = document.getElementById("trace-summary");
const traceList = document.getElementById("trace-list");

const chatForm = document.getElementById("chat-form");
const chatInput = document.getElementById("chat-input");
const dictateBtn = document.getElementById("dictate-btn");

const byokStatusBadge = document.getElementById("byok-status-badge");
const byokForm = document.getElementById("byok-form");
const byokInput = document.getElementById("byok-input");
const byokDeleteBtn = document.getElementById("byok-delete-btn");

let liveClient = null;
let fallbackMode = false;
const history = [];
const transcriptSources = new Map();
let activeModelTranscriptId = null;

function showBanner(text) {
  for (const el of [banner, bannerOut]) {
    if (!el) continue;
    el.textContent = text;
    el.classList.remove("hidden");
  }
}

function hideBanner() {
  for (const el of [banner, bannerOut]) {
    if (!el) continue;
    el.textContent = "";
    el.classList.add("hidden");
  }
}

function setVoiceState(label) {
  voiceStateEl.textContent = label;
  if (liveOverlayState) liveOverlayState.textContent = label;
  const lower = String(label || "").toLowerCase();
  const stateKey = lower.includes("listen")
    ? "listening"
    : lower.includes("think") || lower.includes("connect")
      ? "thinking"
      : lower.includes("speak")
        ? "speaking"
        : "ready";
  if (liveOrbBtn) liveOrbBtn.setAttribute("data-state", stateKey);
  if (micLiveDot) micLiveDot.classList.toggle("hidden", stateKey !== "listening");
}

function appendUserMessage(text) {
  if (!threadEl || !emptyState) return;
  emptyState.classList.add("hidden");
  threadEl.classList.remove("hidden");
  const bubble = document.createElement("div");
  bubble.className = "msg-user";
  bubble.textContent = text;
  threadEl.appendChild(bubble);
}

function showReply(text) {
  emptyState?.classList.add("hidden");
  replyText.textContent = text;
  replyCard.classList.remove("hidden");
  if (liveCaption && text) liveCaption.textContent = text;
}

function formatTrustTag(tag) {
  if (tag === "jivan_vidya") return "Jivan Vidya";
  if (tag === "test_guess") return "Test / Guess";
  return "Your Data";
}

function renderActivityGroup(group) {
  if (!group || !Array.isArray(group.items) || group.items.length === 0) return;
  traceSummary.textContent = group.summary_label || "Activity Trace";
  traceList.replaceChildren();

  for (const item of group.items) {
    const li = document.createElement("li");
    li.className = "trace-item";

    const verb = document.createElement("strong");
    verb.textContent = `${item.verb}:`;
    li.appendChild(verb);

    const summary = document.createElement("span");
    summary.textContent = item.summary;
    li.appendChild(summary);

    const tag = document.createElement("span");
    tag.className = "badge";
    tag.textContent = formatTrustTag(item.trust_tag);
    li.appendChild(tag);

    if (item.source_url && item.timestamp) {
      const link = document.createElement("a");
      link.className = "trace-link";
      link.href = item.source_url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = item.timestamp;
      li.appendChild(link);
    }

    if (item.undo_id) {
      const undoBtn = document.createElement("button");
      undoBtn.type = "button";
      undoBtn.className = "chip-btn";
      undoBtn.textContent = "Undo";
      undoBtn.addEventListener("click", async () => {
        await fetchWithCalmRetry("/api/tools/dispatch", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            turn_id: `undo_${Date.now()}`,
            calls: [
              {
                call_id: `undo_${item.undo_id}`,
                name: "memory",
                arguments: { action: "undo", target_table: item.target, change_id: item.undo_id },
              },
            ],
          }),
        });
        showBanner("Undo request sent.");
      });
      li.appendChild(undoBtn);
    }

    traceList.appendChild(li);
  }

  tracePanel.classList.remove("hidden");
}

function activateKeyboardFallback(message = CALM_QUOTA_MSG) {
  fallbackMode = true;
  setVoiceState("Keyboard Mode");
  showBanner(message);
  chatInput?.focus();
}

async function fetchWithCalmRetry(url, init = {}, maxRetries = 3) {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(url, { credentials: "same-origin", ...init });
      if (res.status >= 500 && attempt < maxRetries) {
        showBanner(CALM_RETRY_MSG);
        await new Promise((r) => setTimeout(r, 300 * 2 ** attempt));
        continue;
      }
      if (res.status !== 429) hideBanner();
      return res;
    } catch {
      if (attempt === maxRetries) {
        showBanner(CALM_RETRY_MSG);
        return null;
      }
      showBanner(CALM_RETRY_MSG);
      await new Promise((r) => setTimeout(r, 300 * 2 ** attempt));
    }
  }
  return null;
}

async function refreshByokStatus() {
  const res = await fetchWithCalmRetry("/api/settings/gemini-key");
  if (!res || !res.ok) return;
  const data = await res.json();
  if (data.configured) {
    byokStatusBadge.textContent = data.source === "byok" ? "Saved" : "Server key";
  } else {
    byokStatusBadge.textContent = "Not set";
  }
}

async function ensureLiveSession() {
  if (fallbackMode) return null;
  if (liveClient) return liveClient;

  setVoiceState("Connecting...");
  const res = await fetchWithCalmRetry("/api/live/session", { method: "POST" });
  if (!res) return null;

  if (res.status === 429) {
    activateKeyboardFallback(CALM_QUOTA_MSG);
    return null;
  }

  if (!res.ok) {
    const data = await res.json().catch(() => null);
    const msg = data?.error?.message || "Voice is unavailable right now. You can use keyboard mode.";
    setVoiceState("Keyboard Mode");
    showBanner(msg);
    return null;
  }

  const session = await res.json();
  try {
    liveClient = await connectLiveWebRTC({
      interactionId: session.interaction_id,
      authToken: session.auth_token,
      stunUrl: session.stun_url,
      audioElement: liveAudio,
      onStatus: () => setVoiceState("Ready"),
      onEvent: (evt) => handleLiveEvent(evt),
      onDisconnect: () => {
        liveClient = null;
        if (!fallbackMode) {
          setVoiceState("Ready");
          showBanner("Voice connection ended calmly. Hold the mic to reconnect.");
        }
      },
      onLevel: (level) => {
        if (liveOrbBtn) {
          const scale = 1 + level * 0.22;
          liveOrbBtn.style.setProperty("--lc-orb-scale", scale.toFixed(3));
        }
      },
    });
    return liveClient;
  } catch (err) {
    if (err?.status === 429) {
      activateKeyboardFallback(CALM_QUOTA_MSG);
    } else {
      activateKeyboardFallback("Could not open the microphone right now. Keyboard mode is ready.");
    }
    return null;
  }
}

async function handleLiveEvent(evt) {
  if (!evt || typeof evt !== "object") return;
  if (evt.event_type === "output.transcript.start" && evt.transcript_id && evt.source) {
    transcriptSources.set(evt.transcript_id, evt.source);
    if (evt.source === "model") {
      setVoiceState("Speaking");
      if (activeModelTranscriptId && activeModelTranscriptId !== evt.transcript_id && replyText.textContent) {
        replyText.textContent = `${replyText.textContent.trim()} `;
      }
      activeModelTranscriptId = evt.transcript_id;
    }
    return;
  }
  if (evt.event_type === "interaction.status_update" && evt.status === "idle" && !fallbackMode) {
    setVoiceState("Ready");
    return;
  }
  if (evt.event_type === "output.transcript.delta" && evt.text) {
    const source = evt.source || transcriptSources.get(evt.transcript_id) || "model";
    if (source === "model") {
      showReply((replyText.textContent || "") + evt.text);
    }
    return;
  }
  if (evt.event_type === "output.transcript.stop" && evt.transcript_id) {
    transcriptSources.delete(evt.transcript_id);
    return;
  }
  if (evt.event_type === "error") {
    const code = String(evt.error?.code || "").toLowerCase();
    if (code.includes("quota") || code.includes("rate_limit") || code.includes("too_many")) {
      activateKeyboardFallback(CALM_QUOTA_MSG);
    }
  }
  if (evt.event_type === "function_call" && evt.name) {
    const res = await fetchWithCalmRetry("/api/tools/dispatch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        turn_id: `live_${Date.now()}`,
        calls: [{ call_id: evt.call_id || "c1", name: evt.name, arguments: evt.arguments || {} }],
      }),
    });
    if (res && res.ok) {
      const data = await res.json();
      if (data.activity_group) renderActivityGroup(data.activity_group);
      for (const toolResult of data.results || []) {
        liveClient?.sendEvent(toolResult);
      }
    }
  }
}

async function startHoldToSpeak() {
  triggerHaptic(15);
  pttBtn.classList.add("active");
  pttBtn.setAttribute("aria-pressed", "true");
  liveOrbBtn?.classList.add("active");
  liveOrbBtn?.setAttribute("aria-pressed", "true");
  const client = await ensureLiveSession();
  if (!client) {
    pttBtn.classList.remove("active");
    pttBtn.setAttribute("aria-pressed", "false");
    liveOrbBtn?.classList.remove("active");
    liveOrbBtn?.setAttribute("aria-pressed", "false");
    return;
  }
  client.setSpeaking(true);
  setVoiceState("Listening");
}

function stopHoldToSpeak() {
  triggerHaptic(10);
  pttBtn.classList.remove("active");
  pttBtn.setAttribute("aria-pressed", "false");
  liveOrbBtn?.classList.remove("active");
  liveOrbBtn?.setAttribute("aria-pressed", "false");
  if (liveClient) {
    liveClient.setSpeaking(false);
    setVoiceState("Ready");
  }
}

for (const holdTarget of [pttBtn, liveOrbBtn].filter(Boolean)) {
  holdTarget.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    startHoldToSpeak();
  });
  holdTarget.addEventListener("pointerup", stopHoldToSpeak);
  holdTarget.addEventListener("pointercancel", stopHoldToSpeak);
  holdTarget.addEventListener("pointerleave", stopHoldToSpeak);
  holdTarget.addEventListener("keydown", (e) => {
    if ((e.key === " " || e.key === "Enter") && !e.repeat) {
      e.preventDefault();
      startHoldToSpeak();
    }
  });
  holdTarget.addEventListener("keyup", (e) => {
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      stopHoldToSpeak();
    }
  });
}

liveOpenBtn?.addEventListener("click", () => {
  liveOverlay?.classList.remove("hidden");
  liveOrbBtn?.focus();
});

liveCloseBtn?.addEventListener("click", () => {
  stopHoldToSpeak();
  liveOverlay?.classList.add("hidden");
  pttBtn?.focus();
});

traceToggle.addEventListener("click", () => {
  const expanded = traceToggle.getAttribute("aria-expanded") === "true";
  traceToggle.setAttribute("aria-expanded", String(!expanded));
  traceList.classList.toggle("hidden", expanded);
});

chatForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const message = chatInput.value.trim();
  if (!message) return;
  triggerHaptic(12);
  chatInput.value = "";
  setVoiceState("Thinking...");

  const res = await fetchWithCalmRetry("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message, history: history.slice(-8) }),
  });

  if (!res) return;
  if (res.status === 429) {
    activateKeyboardFallback(CALM_QUOTA_MSG);
    return;
  }
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    showBanner(err?.error?.message || "Could not send your message right now.");
    setVoiceState("Keyboard Mode");
    return;
  }

  const data = await res.json();
  history.push({ role: "user", text: message });
  history.push({ role: "model", text: data.reply_text });
  appendUserMessage(message);
  showReply(data.reply_text);
  if (data.activity_group) renderActivityGroup(data.activity_group);
  setVoiceState(fallbackMode ? "Keyboard Mode" : "Ready");
});

dictateBtn.addEventListener("click", () => {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) {
    showBanner("Speech dictation is not available in this browser. You can type calmly.");
    return;
  }
  const rec = new SpeechRec();
  rec.lang = "gu-IN";
  rec.interimResults = false;
  setVoiceState("Dictating...");
  rec.onresult = (evt) => {
    const transcript = evt.results?.[0]?.[0]?.transcript || "";
    if (transcript) {
      chatInput.value = transcript;
      chatInput.focus();
    }
    setVoiceState(fallbackMode ? "Keyboard Mode" : "Ready");
  };
  rec.onerror = () => {
    setVoiceState(fallbackMode ? "Keyboard Mode" : "Ready");
  };
  rec.start();
});

byokForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const key = byokInput.value.trim();
  if (!key) return;
  const res = await fetchWithCalmRetry("/api/settings/gemini-key", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ api_key: key }),
  });
  byokInput.value = "";
  if (res && res.ok) {
    fallbackMode = false;
    await refreshByokStatus();
    showBanner("Gemini API key saved securely.");
  } else {
    const err = res ? await res.json().catch(() => null) : null;
    showBanner(err?.error?.message || "Could not save your key. Please check and try again.");
  }
});

byokDeleteBtn.addEventListener("click", async () => {
  const res = await fetchWithCalmRetry("/api/settings/gemini-key", { method: "DELETE" });
  if (res && res.ok) {
    liveClient?.close();
    liveClient = null;
    await refreshByokStatus();
    showBanner("Gemini API key removed.");
  }
});

accountToggle?.addEventListener("click", (e) => {
  e.stopPropagation();
  const open = accountPopover.classList.toggle("hidden") === false;
  accountToggle.setAttribute("aria-expanded", String(open));
});

document.addEventListener("click", (e) => {
  if (!accountPopover || accountPopover.classList.contains("hidden")) return;
  if (!accountPopover.contains(e.target) && !accountToggle.contains(e.target)) {
    accountPopover.classList.add("hidden");
    accountToggle.setAttribute("aria-expanded", "false");
  }
});

for (const chip of document.querySelectorAll(".prompt-chip")) {
  chip.addEventListener("click", () => {
    const prompt = chip.getAttribute("data-prompt");
    if (prompt) {
      chatInput.value = prompt;
      chatInput.focus();
    }
  });
}

document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (liveOverlay && !liveOverlay.classList.contains("hidden")) {
    stopHoldToSpeak();
    liveOverlay.classList.add("hidden");
    pttBtn?.focus();
    return;
  }
  if (accountPopover && !accountPopover.classList.contains("hidden")) {
    accountPopover.classList.add("hidden");
    accountToggle?.setAttribute("aria-expanded", "false");
    accountToggle?.focus();
  }
});

logoutBtn.addEventListener("click", async () => {
  liveClient?.close();
  await fetchWithCalmRetry("/auth/logout", { method: "POST" });
  window.location.reload();
});

async function bootstrap() {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }

  // Keep signed-in full-viewport app sized cleanly above mobile software keyboards.
  if (window.visualViewport) {
    const syncViewportHeight = () => {
      if (!signedInView.classList.contains("hidden")) {
        signedInView.style.height = `${window.visualViewport.height}px`;
      }
    };
    window.visualViewport.addEventListener("resize", syncViewportHeight);
    window.visualViewport.addEventListener("scroll", syncViewportHeight);
  }

  // Honest offline/online status feedback.
  window.addEventListener("offline", () => {
    showBanner("You are offline. Voice and chat will reconnect gently when back online.");
  });
  window.addEventListener("online", () => {
    hideBanner();
  });

  const res = await fetchWithCalmRetry("/api/me");
  if (!res) return;

  if (res.status === 401) {
    signedOutView.classList.remove("hidden");
    signedInView.classList.add("hidden");
    return;
  }

  if (!res.ok) {
    showBanner("Could not check your session right now. Please refresh gently.");
    return;
  }

  const data = await res.json();
  userName.textContent = data.name || "Welcome";
  userEmail.textContent = data.email || "";
  if (data.picture) {
    userAvatar.src = data.picture;
    userAvatar.classList.remove("hidden");
    avatarFallback?.classList.add("hidden");
  } else if (avatarFallback && data.name) {
    avatarFallback.textContent = data.name.trim().charAt(0).toUpperCase() || "U";
  }
  dbStatus.textContent = data.d1_ready
    ? "Private cloud database connected."
    : "Signed in. Waiting for D1 database setup.";

  signedOutView.classList.add("hidden");
  signedInView.classList.remove("hidden");
  await refreshByokStatus();
}

bootstrap();
