// Shared state, permissions, financial/date helpers and confirmed server writes.
// Classic script: inline event handlers and existing shared bindings remain compatible.

let S = {
  role: "",
  name: "",
  me: "",
  bizName: "",
  accounts: [],
  sources: [],
  tx: [],
  rejected: [],
  reqs: [],
  team: [],
  parties: [],
  theme: localStorage.getItem("cashbook-theme") || "dark",
  cur: "₹",
  code: "INR",
  bills: [],
  labour: [],
  att: {},
  ot: {},
  mats: [],
  mm: [],
  superAdmin: false,
  firms: [],
};

let V = { tab: "home", acc: null, party: null };

const $ = (id) => document.getElementById(id);

const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
  );

const money = (n) =>
  (n < 0 ? "−" : "") +
  (S.cur || "") +
  Math.abs(Number(n) || 0).toLocaleString(
    S.code === "INR" ? "en-IN" : undefined,
    { minimumFractionDigits: 2, maximumFractionDigits: 2 },
  );

const today = () => {
  const d = new Date();
  return (
    d.getFullYear() +
    "-" +
    String(d.getMonth() + 1).padStart(2, "0") +
    "-" +
    String(d.getDate()).padStart(2, "0")
  );
};

const isAdmin = () => S.role === "admin" || S.role === "accountant";

const isOwner = () => S.role === "admin";

const RL = {
  admin: "Admin",
  accountant: "Accountant",
  manager: "Manager",
  staff: "Staff",
};

const canManage = () => S.role !== "staff";

// A Super Admin without a firm of their own only has the Firms screen.
const firmsOnly = () => S.superAdmin && !S.role;

const roleLabel = () => RL[S.role] || (S.superAdmin ? "Super Admin" : "");

// Copies the latest server data into S and redraws the screen.
function refresh() {
  Object.assign(S, Storage.snapshot());
  const me = S.team.find((m) => m.id === Storage.myId());
  S.me = me ? me.id : "";
  S.role = me ? me.role : "";
  S.name = me ? me.name : S.superAdmin ? "Super Admin" : "";
  render();
}

// Runs one save on the server. The open form stays open, with everything typed in it,
// until the server has confirmed. Returns true if it was saved.
let SAVING = false;

async function onServer(work) {
  if (SAVING) return false;
  SAVING = true;
  $("box").inert = true;
  try {
    await work();
    refresh();
    return true;
  } catch (e) {
    console.warn("Save failed", e);
    toast(Storage.errorText(e));
    return false;
  } finally {
    SAVING = false;
    $("box").inert = false;
  }
}

const srcName = (id) => (S.sources.find((s) => s.id === id) || {}).name;

// Who an entry was paid to or received from: a vendor or a worker.
const payee = (t) =>
  S.parties.find((p) => p.id === t.party) ||
  S.labour.find((l) => l.id === t.worker);

const kindLabel = { site: "Site", person: "Other" };

const ymd = (d) =>
  d.getFullYear() +
  "-" +
  String(d.getMonth() + 1).padStart(2, "0") +
  "-" +
  String(d.getDate()).padStart(2, "0");

const r2 = (x) => Math.round(x * 100) / 100;

const fmtD = (d) =>
  new Date(d + "T12:00:00").toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });

const sumT = (l, ty) =>
  l
    .filter((t) => t.type === ty && t.status !== "pending")
    .reduce((s, t) => s + t.amt, 0);

const three = (i, o, b) =>
  `<div class="three"><div><b class="in">${money(i)}</b><div class="mute">In</div></div><div><b class="out">${money(o)}</b><div class="mute">Out</div></div>${b === undefined ? "" : `<div><b>${money(b)}</b><div class="mute">Balance</div></div>`}</div>`;

function dateKey(value) {
  if (value instanceof Date && !isNaN(value)) return ymd(value);
  const s = String(value ?? "").trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m)
    return `${m[1]}-${String(m[2]).padStart(2, "0")}-${String(m[3]).padStart(2, "0")}`;
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (m)
    return `${m[3]}-${String(m[2]).padStart(2, "0")}-${String(m[1]).padStart(2, "0")}`;
  const d = new Date(s);
  return isNaN(d) ? "" : ymd(d);
}

const currentMember = () => S.team.find((m) => m.id === S.me);

const canAccessProject = (id) => {
  if (isAdmin()) return true;
  return !!currentMember()?.projectIds?.includes(id);
};

const projectMembers = (id) =>
  S.team.filter(
    (m) => Array.isArray(m.projectIds) && m.projectIds.includes(id),
  );

const acctsM = () => S.accounts.filter((a) => canAccessProject(a.id));

const inMode = (id) => acctsM().some((a) => a.id === id);

const kindOpts = () =>
  '<option value="site">Project / site</option><option value="person">Other</option>';
