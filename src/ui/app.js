const CALM_RETRY_MSG = "એક પળ, નેટવર્ક ફરી જોડાઈ રહ્યું છે...";

const banner = document.getElementById("status-banner");
const signedOutView = document.getElementById("signed-out-view");
const signedInView = document.getElementById("signed-in-view");
const userName = document.getElementById("user-name");
const userEmail = document.getElementById("user-email");
const userAvatar = document.getElementById("user-avatar");
const dbStatus = document.getElementById("db-status");
const logoutBtn = document.getElementById("logout-btn");

function showBanner(text) {
  banner.textContent = text;
  banner.classList.remove("hidden");
}

function hideBanner() {
  banner.textContent = "";
  banner.classList.add("hidden");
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
      hideBanner();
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

async function bootstrap() {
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
  }
  dbStatus.textContent = data.d1_ready
    ? "Private cloud database connected."
    : "Signed in. Waiting for D1 database setup.";

  signedOutView.classList.add("hidden");
  signedInView.classList.remove("hidden");
}

logoutBtn.addEventListener("click", async () => {
  await fetchWithCalmRetry("/auth/logout", { method: "POST" });
  window.location.reload();
});

bootstrap();
