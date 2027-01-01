// Workspace shell, navigation, settings and audit history. Loaded after features.
// Classic script: inline event handlers and existing shared bindings remain compatible.

function nameSheet() {
  formSheet(
    "Your name",
    `<div class="mute">Everyone on the team sees this next to your entries.</div><label>Name</label><input id="f1" value="${esc(S.name)}">`,
    "Save name",
    async () => {
      const n = $("f1").value.trim();
      if (!n) return $("f1").focus();
      if (await onServer(() => Storage.renameMe(n))) closeSheet();
    },
  );
}

function firmSheet() {
  formSheet(
    "Firm name",
    `<div class="mute">Everyone in the firm sees this name in the menu and on reports.</div><label>Name</label><input id="f1" maxlength="120" value="${esc(S.bizName)}">`,
    "Save firm name",
    async () => {
      const n = $("f1").value.trim();
      if (!n) return $("f1").focus();
      if (await onServer(() => Storage.renameFirm(n))) closeSheet();
    },
  );
}

function passwordSheet() {
  formSheet(
    "Change password",
    `<label>Current password</label>${passwordInput("f1", "current-password")}<label>New password (at least 8 characters)</label>${passwordInput("f2", "new-password")}`,
    "Change password",
    async () => {
      if (!$("f1").value) return $("f1").focus();
      if ($("f2").value.length < 8)
        return toast("The new password needs at least 8 characters.");
      if (
        await onServer(() =>
          Storage.changeMyPassword($("f1").value, $("f2").value),
        )
      ) {
        closeSheet();
        toast("Password changed. Other phones have to log in again.");
      }
    },
  );
}

// Chrome and Edge offer the install through this event. iPhones have no such event,
// so Settings shows the steps there instead.
let installPrompt = null;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  installPrompt = e;
});
window.addEventListener("appinstalled", () => (installPrompt = null));

function installRow() {
  if (matchMedia("(display-mode: standalone)").matches || navigator.standalone) return "";
  if (installPrompt)
    return `<div class="acts"><button class="btn ghost" onclick="installApp()">Install app</button></div>`;
  if (/iPhone|iPad/.test(navigator.userAgent))
    return `<p class="mute">To install the app: tap Share, then Add to Home Screen.</p>`;
  return "";
}

async function installApp() {
  const prompt = installPrompt;
  installPrompt = null; // the browser allows each prompt only once
  closeSheet();
  if (prompt) await prompt.prompt();
}

function settingsSheet() {
  openSheet(
    `<h2 style="margin-top:0">Settings</h2><div class="card"><b>${esc(S.name)}</b><div class="mute">${firmsOnly() ? "Runs the app for all firms" : `${roleLabel()} · ${esc(S.bizName)}`}</div></div><label>Theme</label><div class="seg" style="display:flex"><button style="flex:1" class="${S.theme !== "dark" ? "on" : ""}" onclick="setTheme('light')">Day</button><button style="flex:1" class="${S.theme === "dark" ? "on" : ""}" onclick="setTheme('dark')">Night</button></div><div class="acts">${firmsOnly() ? "" : `<button class="btn ghost" onclick="nameSheet()">Change your name</button>`}<button class="btn ghost" onclick="passwordSheet()">Change password</button></div>${isOwner() ? `<div class="acts"><button class="btn ghost" onclick="firmSheet()">Change firm name</button></div>` : ""}${installRow()}<div class="acts"><button class="btn bad" onclick="logOut()">Log out</button><button class="btn" onclick="closeSheet()">Done</button></div>`,
    null,
  );
}

function setTheme(t) {
  S.theme = t;
  localStorage.setItem("cashbook-theme", t);
  render();
  settingsSheet();
}

function routeSnapshot() {
  return {
    cashBookRoute: true,
    tab: V.tab,
    acc: V.acc || null,
    party: V.party || null,
    mat: V.mat || null,
    worker: V.worker || null,
  };
}

function pushRoute() {
  try {
    history.pushState(routeSnapshot(), "", "#cashbook");
  } catch (e) {
    console.warn("Navigation history unavailable", e);
  }
}

function restoreRoute(st) {
  if (st && st.cashBookRoute) {
    V.tab = st.tab || "home";
    V.acc = st.acc || null;
    V.party = st.party || null;
    V.mat = st.mat || null;
    V.worker = st.worker || null;
  } else {
    V.tab = "home";
    V.acc = null;
    V.party = null;
    V.mat = null;
    V.worker = null;
  }
  render();
  window.scrollTo(0, 0);
}

function go(t) {
  V.tab = t;
  V.acc = null;
  V.party = null;
  V.mat = null;
  V.worker = null;
  pushRoute();
  render();
  window.scrollTo(0, 0);
}

async function auditSheet() {
  openSheet(`<div class="mute">Loading activity…</div>`, null);
  let rows;
  try {
    rows = await Storage.auditLog(200);
  } catch (e) {
    closeSheet();
    return toast("The activity history couldn't be loaded.");
  }
  openSheet(
    `<h2 style="margin-top:0">Activity history</h2><p class="mute">The latest ${rows.length} changes by anyone on the team, newest first.</p>${rows.map(auditRow).join("") || '<div class="empty">No changes recorded yet.</div>'}<div class="acts"><button class="btn ghost" onclick="closeSheet()">Close</button></div>`,
    null,
  );
}

function auditRow(x) {
  const KIND = {
    transactions: "Entry",
    projects: "Project",
    users: "Team member",
    change_requests: "Change request",
    sources: "Source",
    parties: "Vendor",
    bills: "Bill",
    workers: "Worker",
    attendance: "Attendance",
    materials: "Material",
    stock_moves: "Stock movement",
    firms: "Firm",
    settings: "Settings",
  };
  const DID = { create: "added", update: "changed", delete: "deleted" };
  const now = x.after || x.before;
  const about =
    now.amount_paise !== undefined
      ? `${now.type === "in" ? "Cash In " : now.type === "out" ? "Cash Out " : ""}${money(now.amount_paise / 100)}${now.note ? " · " + now.note : ""}`
      : now.name || "";
  const value = (k, v) => {
    if (k.endsWith("_paise")) return money(v / 100);
    const known = [S.accounts, S.team, S.parties, S.labour, S.sources].flat();
    const one = (id) => known.find((r) => r.id === id)?.name || id;
    if (Array.isArray(v)) return v.map(one).join(", ") || "none";
    if (v && typeof v === "object") return JSON.stringify(v);
    return String(one(v) || "none");
  };
  const changes =
    x.action === "update"
      ? Object.keys(x.after)
          .filter(
            (k) =>
              !["updated", "decided_at"].includes(k) &&
              JSON.stringify(x.before[k]) !== JSON.stringify(x.after[k]),
          )
          .map(
            (k) =>
              `<div class="mute">${esc(k.replace(/_paise$/, "").replace(/_/g, " "))}: ${esc(value(k, x.before[k]))} → ${esc(value(k, x.after[k]))}</div>`,
          )
          .join("")
      : "";
  return `<div class="tx"><div class="row"><b>${KIND[x.collection] || esc(x.collection)} ${DID[x.action]}</b><span class="mute">${new Date(x.at).toLocaleString()}</span></div><div>${esc(about)}</div>${changes}<div class="mute">by ${esc(x.who)}</div></div>`;
}

function render() {
  window.RKUI?.disposeView();
  document.documentElement.setAttribute(
    "data-theme",
    S.theme === "dark" ? "dark" : "light",
  );
  // Data is only ever drawn while someone is logged in.
  if (SESSION !== "ready") {
    $("app").className = "auth-app";
    $("app").innerHTML = sessionView();
    window.RKUI?.enhanceView();
    return;
  }
  if (firmsOnly()) V.tab = "firms";
  else if (V.tab === "firms" && !S.superAdmin) V.tab = "home";
  const t = V.tab;
  if (t === "acc" && V.acc && !S.accounts.find((a) => a.id === V.acc))
    V.acc = null;
  const T = {
    home: "Overview",
    projectdash: "Project dashboard",
    acc: "Projects",
    src: "Sources",
    req: "Approvals",
    hist: "Payments",
    reports: "Reports",
    tools: "Tools",
    calc: "Calculator",
    meas: "Measurements",
    party: "Vendors",
    lab: "Labour attendance",
    team: "Team",
    mat: "Material stock",
    firms: "Firms",
  };
  const M = {
    home: homeView,
    projectdash: projectDashboardView,
    acc: () => (V.acc ? accView() : accList()),
    src: srcView,
    req: reqView,
    hist: () => listBlock(null),
    reports: reportView,
    tools: toolsView,
    calc: calcView,
    meas: measView,
    party: partyView,
    lab: labView,
    team: teamView,
    mat: matView,
    firms: firmsView,
  };
  const back =
    t === "home"
      ? ""
      : t === "acc" && V.acc
        ? "acc"
        : t === "party" && V.party
          ? "party"
          : t === "lab" && V.worker
            ? "lab"
          : t === "mat" && V.mat
            ? "mat"
            : ["calc", "meas"].includes(t)
              ? "tools"
              : "home";
  const ttl =
    t === "acc" && V.acc
      ? S.accounts.find((a) => a.id === V.acc).name
      : t === "party" && V.party && S.parties.find((p) => p.id === V.party)
        ? S.parties.find((p) => p.id === V.party).name
        : t === "lab" && V.worker && S.labour.find((l) => l.id === V.worker)
          ? S.labour.find((l) => l.id === V.worker).name
          : T[t];
  const detailed = (t === "acc" && V.acc) || (t === "party" && V.party) || (t === "mat" && V.mat) || (t === "lab" && V.worker);
  $("app").className = "workspace";
  $("app").innerHTML = `${sidebarView(t)}
    <main class="main-area">
      <header class="workspace-header">
        <div class="row header-left">
          <button class="icon-button mobile-menu" onclick="toggleNav()" aria-label="Open navigation" aria-expanded="false">${rkIcon("Menu")}</button>
          ${back && (detailed || ["calc","meas"].includes(t)) ? `<button class="icon-button" onclick="go('${back}')" aria-label="Back">${rkIcon("ArrowLeft")}</button>` : ""}
          <div><div class="breadcrumb">${esc(t === "firms" ? CONFIG.appName : S.bizName)} <span>/</span> ${t === "firms" ? "Super Admin" : detailed ? esc(T[t]) : "Workspace"}</div><h1>${esc(ttl)}</h1></div>
        </div>
        <div class="header-actions">
          <button class="icon-button theme-button" onclick="toggleWorkspaceTheme()" aria-label="Switch colour theme" title="Switch colour theme">${rkIcon(S.theme === "dark" ? "Sun" : "Moon")}</button>
          ${isOwner() ? `<button class="icon-button" onclick="auditSheet()" title="Activity" aria-label="Activity history">${rkIcon("History")}</button>` : ""}
          <button class="profile-button" onclick="settingsSheet()" aria-label="Account settings"><span class="avatar">${esc(initials(S.name))}</span><span class="profile-text"><b>${esc(S.name || "Account")}</b><small>${esc(roleLabel())}</small></span>${rkIcon("ChevronDown")}</button>
        </div>
      </header>
      <div class="page-view" data-view="${t}" data-detail="${Boolean(detailed)}">${M[t]()}</div>
      ${creditsView()}
    </main>${mobileNav(t)}`;
  if (t === "meas") measInit();
  window.RKUI?.enhanceView();
}

function creditsView() {
  return `<footer class="credits"><span>Concept by <b>Rishav Jain</b></span><span>Designed by <b>Shrey</b></span></footer>`;
}

function rkIcon(name) {
  return `<span class="rk-icon" data-rk-icon="${name}" aria-hidden="true"></span>`;
}

function initials(name) { return String(name || "RK").trim().split(/\s+/).slice(0,2).map(x => x[0] || "").join("").toUpperCase(); }

function navItem(tab, label, icon, active, count = 0) {
  return `<button class="nav-item ${active === tab ? "active" : ""}" onclick="go('${tab}')" ${active === tab ? 'aria-current="page"' : ""}>${rkIcon(icon)}<span>${label}</span>${count ? `<span class="nav-count">${count}</span>` : ""}</button>`;
}

function sidebarView(t) {
  const firms = ["Super Admin", [["firms","Firms","Building2"]]];
  const groups = firmsOnly() ? [firms] : [
    ...(S.superAdmin ? [firms] : []),
    ["Workspace", [["home","Overview","LayoutDashboard"],["projectdash","Project dashboard","ChartColumn"],["acc","Projects","Building2"],["hist","Payments","ArrowLeftRight"],["req","Approvals","ClipboardCheck",visiblePending()]]],
    ["Site operations", [["party","Vendors","Handshake"],["lab","Labour","HardHat"],["mat","Materials","Package"],["team","Team","Users"]]],
    ["Finance & tools", [["src","Sources","Wallet"],["reports","Reports","ChartNoAxesCombined"],["tools","Tools","Calculator"]]]
  ];
  const active = ["calc","meas"].includes(t) ? "tools" : t;
  return `<button class="nav-scrim" onclick="toggleNav(false)" aria-label="Close navigation"></button><aside class="sidebar" aria-label="Main navigation">
    <button class="brand" onclick="go('home')"><span class="brand-mark">${rkIcon("Building2")}</span><span><strong title="${esc(S.bizName)}">${esc(S.bizName || CONFIG.appName)}</strong><small>${esc(firmsOnly() ? "Super Admin" : CONFIG.appName)}</small></span></button>
    <div class="sidebar-links">${groups.map(([label,items]) => `<div class="nav-group"><div class="nav-label">${label}</div>${items.map(([id,n,icon,count])=>navItem(id,n,icon,active,count)).join("")}</div>`).join("")}</div>
    <div class="sidebar-footer">${firmsOnly() ? "" : `<button class="nav-item" onclick="dataSheet()">${rkIcon("Download")}<span>Export data</span></button>`}<button class="nav-item" onclick="settingsSheet()">${rkIcon("Settings")}<span>Settings</span></button><div class="sidebar-user"><span class="avatar">${esc(initials(S.name))}</span><div><strong>${esc(S.name || "Account")}</strong><small>${esc(roleLabel())}</small></div><button class="icon-button" onclick="logOut()" aria-label="Log out" title="Log out">${rkIcon("LogOut")}</button></div></div>
  </aside>`;
}

function mobileNav(t) {
  if (firmsOnly()) return "";
  return `<div class="mobile-tabs" aria-label="Quick navigation">${[["home","Overview","LayoutDashboard"],["acc","Projects","Building2"],["hist","Payments","ArrowLeftRight"],["req","Approvals","ClipboardCheck"]].map(([id,l,i])=>navItem(id,l,i,t)).join("")}<button class="nav-item" onclick="toggleNav()" aria-label="More navigation">${rkIcon("Menu")}<span>More</span></button></div>`;
}

function toggleNav(force) {
  const app = $("app");
  const open = typeof force === "boolean" ? force : !app.classList.contains("nav-open");
  app.classList.toggle("nav-open",open);
  app.querySelector(".mobile-menu")?.setAttribute("aria-expanded",String(open));
}

function toggleWorkspaceTheme() {
  S.theme = S.theme === "dark" ? "light" : "dark";
  localStorage.setItem("cashbook-theme",S.theme);
  render();
}

// Android browser/PWA Back handling.
(function installAndroidBackNavigation() {
  let exitingArmed = false;
  try {
    history.replaceState(routeSnapshot(), "", location.href);
  } catch (e) {}
  window.addEventListener("popstate", function (event) {
    const sheet = $("sheet");
    if (sheet && !sheet.hidden) {
      closeSheet();
      try {
        history.pushState(routeSnapshot(), "", "#cashbook");
      } catch (e) {}
      return;
    }
    if (event.state && event.state.cashBookRoute) {
      restoreRoute(event.state);
      exitingArmed = false;
      return;
    }
    if (V.tab !== "home" || V.acc || V.party || V.mat) {
      restoreRoute({ cashBookRoute: true, tab: "home" });
      try {
        history.pushState(routeSnapshot(), "", "#cashbook");
      } catch (e) {}
      exitingArmed = false;
      return;
    }
    if (!exitingArmed) {
      exitingArmed = true;
      toast("Press Back again to exit the Cash Book.");
      try {
        history.pushState(routeSnapshot(), "", "#cashbook");
      } catch (e) {}
      setTimeout(() => {
        exitingArmed = false;
      }, 2200);
    }
  });
  window.addEventListener("keydown", function (e) {
    if (e.key !== "Escape" && e.key !== "Backspace") return;
    const target = e.target,
      editable =
        target &&
        (target.isContentEditable ||
          /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
    if (e.key === "Backspace" && editable) return;
    const sheet = $("sheet");
    if (sheet && !sheet.hidden) {
      e.preventDefault();
      closeSheet();
      return;
    }
    if (V.tab !== "home" || V.acc || V.party || V.mat) {
      e.preventDefault();
      restoreRoute({ cashBookRoute: true, tab: "home" });
    }
  });
})();
