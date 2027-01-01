// What each person may see, and what they may do without approval. The server enforces
// the same rules; this only decides what to show.
// Classic script: inline event handlers and existing shared bindings remain compatible.

const SECTIONS = [
  ["overview", "Overview", "Overview, project totals and entries added by other people"],
  ["payments", "Payments", "The list of entries across projects"],
  ["reports", "Reports", "Reports and exports"],
  ["vendors", "Vendors", "Vendors, bills and what is owed"],
  ["labour", "Labour", "Attendance, overtime and wages"],
  ["materials", "Materials", "Material stock"],
  ["sources", "Sources", "Where money comes from"],
  ["team", "Team", "The list of people"],
  ["tools", "Tools", "Calculator and measurements"],
];
const SECTION_NAME = Object.fromEntries(SECTIONS.map(([id, name]) => [id, name]));
// Screens that aren't here are open to everyone: Projects and Approvals.
const SCREEN_SECTION = {
  home: "overview",
  projectdash: "overview",
  hist: "payments",
  reports: "reports",
  party: "vendors",
  lab: "labour",
  mat: "materials",
  src: "sources",
  team: "team",
  tools: "tools",
  calc: "tools",
  meas: "tools",
};

const canSee = (section) =>
  isOwner() || !(currentMember()?.hidden || []).includes(section);
const canOpen = (tab) =>
  tab === "activity" ? isOwner() : !SCREEN_SECTION[tab] || canSee(SCREEN_SECTION[tab]);

// In rupees: 0 = none, Infinity = any amount.
const limitOf = (m, kind) =>
  m?.role === "admin" ? Infinity : (m?.[kind] ?? (isAdmin() ? Infinity : 0));
const ownLimit = () => (isOwner() ? Infinity : limitOf(currentMember(), "own"));
const approveLimit = () => (isOwner() ? Infinity : limitOf(currentMember(), "approve"));

// Without the overview people only get their own entries, so totals would be wrong.
const seesAllEntries = () => canSee("overview") || approveLimit() > 0;

// May this person approve, change or delete this entry themselves?
const mayDecide = (t, newAmount = 0) =>
  Math.max(t.amt, newAmount) <= (t.byId === S.me ? ownLimit() : approveLimit());

function mayResolve(r, t) {
  const own = r.whoId === S.me || t.byId === S.me;
  return (
    Math.max(t.amt, r.data.amt || 0) <= (own ? ownLimit() : approveLimit()) &&
    canAccessProject(r.data.acc || t.acc)
  );
}

const limitText = (amount) =>
  amount === Infinity ? "any amount" : amount ? "up to " + money(amount) : "no";

function accessSummary(m) {
  if (m.role === "admin") return "";
  const off = (m.hidden || []).map((s) => SECTION_NAME[s]).join(", ");
  const own = limitOf(m, "own"),
    approve = limitOf(m, "approve");
  return `<div class="mute">${own === Infinity ? "Own entries never need approval" : own ? `Own entries over ${money(own)} need approval` : "Own entries need approval"} · ${approve ? `Approves others: ${limitText(approve)}` : "Can't approve others"}${off ? ` · Can't see: ${off}` : ""}</div>`;
}

function accessSheet(id) {
  if (!isOwner()) return toast("Only the admin can change access.");
  const m = S.team.find((x) => x.id === id);
  if (!m || m.role === "admin") return toast("An admin can always see and do everything.");
  const limitField = (name, current, options) => {
    const chosen = current === Infinity ? "any" : current ? "upto" : "none";
    return `<select id="${name}" onchange="$('${name}box').hidden=this.value!=='upto'">${options.map(([v, label]) => `<option value="${v}" ${v === chosen ? "selected" : ""}>${label}</option>`).join("")}</select><div id="${name}box" ${chosen === "upto" ? "" : "hidden"}><label for="${name}amt">Amount</label><input id="${name}amt" inputmode="decimal" placeholder="e.g. 5000" value="${chosen === "upto" ? current : ""}"></div>`;
  };
  const projects = (m.projectIds || [])
    .map((p) => S.accounts.find((a) => a.id === p)?.name)
    .filter(Boolean);
  formSheet(
    `Access · ${esc(m.name)}`,
    `<div class="mute">${RL[m.role]} · ${m.role === "accountant" ? "works in every project" : projects.length ? "works in " + projects.map(esc).join(", ") : "not in any project yet"}</div><h3>Sections they can see</h3>${SECTIONS.map(([s, name, hint]) => `<label class="row access-section"><input type="checkbox" class="accesssection" value="${s}" ${(m.hidden || []).includes(s) ? "" : "checked"}><span>${name}<small class="mute">${hint}</small></span></label>`).join("")}<div class="mute">Projects and Approvals are always there. Without Overview they see only the entries they added, unless they can approve.</div><h3>Their own entries</h3>${limitField("ownlimit", limitOf(m, "own"), [["none", "Always need approval"], ["upto", "Need approval above an amount"], ["any", "Never need approval"]])}<div class="mute">The same goes for changing or deleting their own entries.</div><h3>Entries by other people</h3>${limitField("approvelimit", limitOf(m, "approve"), [["none", "Can't approve"], ["upto", "Can approve up to an amount"], ["any", "Can approve any amount"]])}<div class="mute">This covers approving, rejecting, changing and deleting, in the projects they can see. Anything above the amount needs someone with a higher limit.</div><div class="errmsg" id="accessmsg" role="alert"></div>`,
    "Save access",
    async () => {
      const limits = {};
      $("accessmsg").textContent = "";
      for (const name of ["ownlimit", "approvelimit"]) {
        const choice = $(name).value;
        limits[name] = choice === "any" ? Infinity : 0;
        if (choice !== "upto") continue;
        const amount = ev($(name + "amt").value);
        if (!(amount > 0)) {
          $("accessmsg").textContent = "Enter an amount greater than 0.";
          return $(name + "amt").focus();
        }
        limits[name] = r2(amount);
      }
      const shown = checkedValues("accesssection");
      const access = {
        hidden: SECTIONS.map(([s]) => s).filter((s) => !shown.includes(s)),
        own: limits.ownlimit,
        approve: limits.approvelimit,
      };
      if (await onServer(() => Storage.setAccess(id, access))) closeSheet();
    },
  );
}
