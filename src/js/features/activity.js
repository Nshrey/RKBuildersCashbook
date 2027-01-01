// Activity log: who did what, and when. Only the admin can read it.
// Classic script: inline event handlers and existing shared bindings remain compatible.

const ACTIVITY_PAGE = 50;
// rows is null until the first page is asked for.
const ACT = { rows: null, more: false, busy: false, failed: false, who: "", what: "", from: "", to: "" };

const ACTIVITY_KIND = {
  transactions: "Entry",
  change_requests: "Change request",
  projects: "Project",
  users: "Team member",
  parties: "Vendor",
  bills: "Bill",
  workers: "Worker",
  attendance: "Attendance",
  materials: "Material",
  stock_moves: "Stock movement",
  sources: "Source",
  firms: "Firm",
  settings: "Settings",
};

async function loadActivity(older = false) {
  if (ACT.busy && older) return;
  const asked = (ACT.asked = {}); // an answer to an earlier filter is ignored
  ACT.busy = true;
  ACT.failed = false;
  if (!older) ACT.rows = [];
  drawActivity();
  try {
    const rows = await Storage.auditLog({
      count: ACTIVITY_PAGE,
      before: older ? ACT.rows.at(-1).id : null,
      who: ACT.who,
      what: ACT.what,
      from: ACT.from,
      to: ACT.to,
    });
    if (ACT.asked !== asked) return;
    ACT.rows.push(...rows);
    ACT.more = rows.length === ACTIVITY_PAGE;
  } catch (e) {
    console.warn("Activity not loaded", e);
    if (ACT.asked !== asked) return;
    ACT.failed = true;
  }
  ACT.busy = false;
  drawActivity();
}

function filterActivity(key, value) {
  ACT[key] = value;
  loadActivity();
}

function activityView() {
  if (!ACT.rows) setTimeout(loadActivity);
  const option = (value, label, chosen) =>
    `<option value="${value}" ${chosen === value ? "selected" : ""}>${esc(label)}</option>`;
  return `<div class="card activity-filters"><div><label for="actwho">Person</label><select id="actwho" onchange="filterActivity('who',this.value)">${option("", "Everyone", ACT.who)}${S.team.map((m) => option(m.id, m.name, ACT.who)).join("")}</select></div><div><label for="actwhat">Activity</label><select id="actwhat" onchange="filterActivity('what',this.value)">${option("", "Everything", ACT.what)}${option("decisions", "Approvals and rejections", ACT.what)}${Object.entries(ACTIVITY_KIND)
    .filter(([k]) => k !== "settings")
    .map(([k, label]) => option(k, label, ACT.what))
    .join("")}</select></div><div><label for="actfrom">From</label><input id="actfrom" type="date" value="${ACT.from}" onchange="filterActivity('from',this.value)"></div><div><label for="actto">To</label><input id="actto" type="date" value="${ACT.to}" onchange="filterActivity('to',this.value)"></div></div><div id="actlist" aria-live="polite">${activityList()}</div>`;
}

function drawActivity() {
  if ($("actlist")) $("actlist").innerHTML = activityList();
}

function activityList() {
  const rows = ACT.rows || [];
  const end = ACT.failed
    ? `<div class="empty">The activity couldn't be loaded.<br><button class="btn ghost sm" onclick="loadActivity(${rows.length > 0})">Try again</button></div>`
    : ACT.busy || !ACT.rows
      ? `<div class="empty">Loading activity…</div>`
      : !rows.length
        ? `<div class="empty">No activity found.</div>`
        : ACT.more
          ? `<div class="acts"><button class="btn ghost" onclick="loadActivity(true)">Show older</button></div>`
          : "";
  return `${rows.length ? `<div class="card">${rows.map(auditRow).join("")}</div>` : ""}${end}`;
}

const activityTime = (at) =>
  new Date(at).toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

// What happened, in a word or two: "Entry approved", "Team member deactivated".
function activityTitle(x) {
  const kind = ACTIVITY_KIND[x.collection] || esc(x.collection),
    was = x.before || {},
    now = x.after || {};
  if (x.action === "create") {
    if (x.collection === "transactions")
      return now.status === "pending"
        ? "Entry added, waiting for approval"
        : "Entry added, no approval needed";
    if (x.collection === "change_requests")
      return now.action === "delete" ? "Asked to delete an entry" : "Asked to change an entry";
    return `${kind} added`;
  }
  if (x.action === "delete") return `${kind} deleted`;
  if (now.status !== was.status && ["transactions", "change_requests"].includes(x.collection))
    return `${kind} ${now.status === "pending" ? "moved back to waiting" : now.status}`;
  if (x.collection === "users" && now.password_changed) return "Password changed";
  if (["users", "workers"].includes(x.collection) && now.active !== was.active)
    return `${kind} ${now.active ? "switched on again" : x.collection === "users" ? "deactivated" : "removed"}`;
  return `${kind} changed`;
}

function auditRow(x) {
  const now = x.after || x.before;
  const known = [S.accounts, S.team, S.parties, S.labour, S.sources, S.mats].flat();
  const one = (id) => known.find((r) => r.id === id)?.name;
  const LABEL = {
    hidden: "sections switched off",
    own_limit_paise: "own entries without approval up to",
    approve_limit_paise: "approves others up to",
  };
  const value = (k, v) => {
    if (k.endsWith("_limit_paise"))
      return v === null ? "any amount" : v ? money(v / 100) : "none";
    if (k.endsWith("_paise")) return money(v / 100);
    if (k === "hidden") return v.map((s) => SECTION_NAME[s] || s).join(", ") || "none";
    if (Array.isArray(v)) return v.map((id) => one(id) || "someone").join(", ") || "none";
    if (v && typeof v === "object") return JSON.stringify(v);
    if (v === null || v === "") return "none";
    return one(v) || (/^[0-9a-f-]{36}$/.test(v) ? "no longer in the app" : String(v));
  };
  const line = (k, v) =>
    `<div class="mute">${esc(LABEL[k] || k.replace(/_paise$/, "").replace(/_/g, " "))}: ${v}</div>`;
  const about = [
    now.amount_paise !== undefined
      ? `${now.type === "in" ? "Cash In " : now.type === "out" ? "Cash Out " : ""}${money(now.amount_paise / 100)}`
      : now.name,
    one(now.worker),
    one(now.party),
    one(now.material),
    typeof now.project === "string" && one(now.project),
    x.collection === "attendance" && `${fmtD(now.date)} · ${MARK_NAME[now.mark] || now.mark}`,
    now.note,
  ].filter(Boolean);
  const changes =
    x.action === "update"
      ? Object.keys(x.after)
          .filter(
            (k) =>
              !["updated", "status", "decided_at", "decided_by", "marked_by", "password_changed"].includes(k) &&
              JSON.stringify(x.before[k]) !== JSON.stringify(x.after[k]),
          )
          .map((k) => line(k, `${esc(value(k, x.before[k]))} → ${esc(value(k, x.after[k]))}`))
      : [];
  // A request to change an entry lists what was asked for.
  const asked =
    x.collection === "change_requests" && now.proposed
      ? Object.entries(now.proposed).map(([k, v]) => line(k, esc(value(k, v))))
      : [];
  return `<div class="tx"><div class="row"><b>${activityTitle(x)}</b><span class="mute">${activityTime(x.at)}</span></div>${about.length ? `<div>${about.map(esc).join(" · ")}</div>` : ""}${[...changes, ...asked].join("")}<div class="mute">by ${esc(x.who)}</div></div>`;
}
