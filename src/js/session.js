// Login, starting the app, and keeping the screen up to date with the server.
//
// SESSION is what the app is showing:
//   starting     checking a saved login and loading the data
//   login        the login form
//   unreachable  no connection to the server at startup
//   ready        logged in, with data on screen
let SESSION = "starting";
document.title = CONFIG.appName;

function sessionView() {
  const card = (inside) =>
    `<div class="auth-layout"><div class="auth-brand-panel"><div class="auth-brand"><span class="brand-mark">${rkIcon("Building2")}</span><strong>${esc(CONFIG.appName)}</strong></div><div class="auth-message"><h1>Manage your projects.<br>Know your numbers.</h1><p>Cash, projects and approvals for your firm</p></div><div class="auth-art" aria-hidden="true"><div></div><div></div><div></div><div></div></div></div><div class="login"><div class="auth-mobile-brand"><span class="brand-mark">${rkIcon("Building2")}</span> ${esc(CONFIG.appName)}</div><h1>${SESSION === "login" ? "Welcome back" : esc(CONFIG.appName)}</h1><p class="mute">${SESSION === "login" ? "Sign in to your workspace." : ""}</p><div class="card">${inside}</div>${creditsView()}</div></div>`;
  if (SESSION === "starting") return card(`<div class="empty">Loading…</div>`);
  if (SESSION === "unreachable")
    return card(
      `<b>Can't reach the server</b><div class="mute">Check your internet connection. If it's working, try again in a few minutes.</div><button class="btn" onclick="location.reload()">Try again</button>`,
    );
  return card(
    `<form onsubmit="event.preventDefault();logIn()"><label for="lphone">Phone number</label><input id="lphone" type="tel" autocomplete="username" required><label for="lpass">Password</label>${passwordInput("lpass", "current-password")}<div class="errmsg" id="lmsg" role="alert"></div><button class="btn" id="lbtn">Log in</button></form><div class="mute" style="margin-top:14px">Forgot your password? Ask the admin to set a new one.</div>`,
  );
}

function show(state) {
  SESSION = state;
  render();
}

async function logIn() {
  const button = $("lbtn");
  if (button.disabled) return;
  button.disabled = true;
  $("lmsg").textContent = "";
  try {
    await Storage.login($("lphone").value, $("lpass").value);
  } catch (e) {
    button.disabled = false;
    $("lmsg").textContent =
      e?.status === 0
        ? "Can't reach the server. Check your internet connection."
        : e?.status === 403
          ? "This account is deactivated. Ask the admin."
          : e?.status === 429
            ? "Too many tries. Wait a minute and try again."
            : "Wrong phone number or password.";
    return;
  }
  await startSession();
}

function logOut() {
  Storage.logout();
  closeSheet();
  $("box").innerHTML = "";
  Object.assign(ACT, { rows: null, who: "", what: "", from: "", to: "" });
  Object.assign(V, { tab: "home", acc: null, party: null, mat: null, worker: null });
  Object.assign(S, Storage.snapshot(), { me: "", role: "", name: "" });
  show("login");
}

// Checks the saved login, loads everything and opens the app.
async function startSession() {
  show("starting");
  // Renewing an old login can take half a minute to fail, so don't wait for all of it.
  const login = await Promise.race([
    Storage.loginState(),
    new Promise((resolve) => setTimeout(resolve, 8000, "unknown")),
  ]);
  if (login === "out") return show("login");
  if (login === "unknown") return show("unreachable");
  try {
    await Storage.refreshLogin();
    await Storage.load();
  } catch (e) {
    console.warn("Start failed", e);
    if ([401, 403, 404].includes(e?.status)) return logOut();
    return show("unreachable");
  }
  SESSION = "ready";
  refresh();
  Storage.subscribe(serverChanged);
}

// ---------------- keeping up to date ----------------

let UPDATE_TIMER = null,
  RELOAD_NEEDED = false,
  OFFLINE = false;

// Changes often arrive several at a time, so they are drawn together.
function serverChanged(reload) {
  RELOAD_NEEDED = RELOAD_NEEDED || !!reload;
  clearTimeout(UPDATE_TIMER);
  UPDATE_TIMER = setTimeout(() => {
    if (RELOAD_NEEDED) reloadAll();
    else drawUpdate();
  }, 300);
}
async function reloadAll() {
  if (SESSION !== "ready") return;
  if (SAVING) return serverChanged(true);
  RELOAD_NEEDED = false;
  try {
    await Storage.refreshLogin();
    await Storage.load();
    drawUpdate();
  } catch (e) {
    console.warn("Reload failed", e);
    if ([401, 403, 404].includes(e?.status)) logOut();
  }
}
// Redraws with new data, but not underneath someone who is typing, saving or using a menu.
function drawUpdate() {
  if (SESSION !== "ready") return;
  const typing =
    $("app").contains(document.activeElement) &&
    /^(INPUT|SELECT)$/.test(document.activeElement.tagName);
  const menuOpen = document.querySelector(".tx-menu[open]");
  if (typing || menuOpen || SAVING || MARKS_SAVING) return serverChanged();
  refresh();
}

Storage.onSignedOut(() => {
  if (SESSION !== "ready") return;
  logOut();
  toast("Please log in again.");
});
Storage.onOnlineChange((online) => {
  OFFLINE = !online;
  $("offline").hidden = online || SESSION !== "ready";
});
// Phones pause the app in the background, so catch up when it comes back.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) reloadAll();
});
window.addEventListener("online", () => {
  if (SESSION === "unreachable") location.reload();
  else reloadAll();
});
setInterval(() => {
  if (OFFLINE) reloadAll();
}, 10000);

startSession();
