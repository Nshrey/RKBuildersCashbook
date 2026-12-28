// Cash Book app logic. Loaded as a classic script (not a module):
// functions stay global because the HTML uses inline onclick handlers.
// Server calls are in storage.js; login and live updates are in session.js.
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
const uid = () => Math.random().toString(36).slice(2, 9);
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
function toast(m) {
  const e = $("toast");
  e.textContent = m;
  e.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (e.hidden = true), 6000);
}
window.addEventListener("error", (e) => {
  console.error("Cash Book error", e.error || e.message);
  const t = $("toast");
  if (t) {
    t.textContent =
      "Something went wrong. Your saved entries should remain safe; please reopen the app and try again.";
    t.hidden = false;
  }
});
window.addEventListener("unhandledrejection", (e) => {
  console.error("Cash Book async error", e.reason);
  const t = $("toast");
  if (t) {
    t.textContent =
      "A background task failed. Please retry; your existing entries have not been intentionally changed.";
    t.hidden = false;
  }
});

// Only the Excel import still calls this. It is closed until it writes to the server.
function save() {
  toast(
    "This part of the app isn't connected to the server yet, so nothing was saved.",
  );
  refresh();
}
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
const kindLabel = { site: "Site", person: "Other" };

function openSheet(html, onSave) {
  window.RKUI?.disposeSheet();
  $("box").innerHTML = html;
  $("sheet").hidden = false;
  S._cb = onSave;
  window.RKUI?.enhanceSheet();
}
function closeSheet() {
  window.RKUI?.disposeSheet();
  $("sheet").hidden = true;
  $("sheet").classList.remove("full");
}
$("sheet").addEventListener("click", (e) => {
  if (e.target.id === "sheet") closeSheet();
});
function formSheet(title, fields, saveLabel, cb, extra = "") {
  openSheet(
    `<h2 style="margin-top:0">${title}</h2>${fields}${extra}<div class="acts"><button class="btn ghost" onclick="closeSheet()">Cancel</button><button class="btn" onclick="S._cb()">${saveLabel}</button></div>`,
    cb,
  );
}

function openAcc(id) {
  if (!canAccessProject(id))
    return toast("You are not assigned to this project.");
  V.acc = id;
  pushRoute();
  render();
  window.scrollTo(0, 0);
}
function addAcc() {
  if (!canManage()) return toast("Only managers and above can add this.");
  const id = Storage.newId();
  const teamOpts = assignableMembers()
    .filter((m) => m.id !== S.me)
    .map((m) => memberCheckbox(m, "newprojmember", false))
    .join("");
  formSheet(
    "New project",
    `<label>Project name</label><input id="f1" placeholder="Enter project name"><label>Type</label><select id="f2">${kindOpts()}</select><h3>Assign team members</h3><div class="mute">Choose who can view and work in this project. A person can be assigned to several projects.</div>${teamOpts || '<div class="mute">Add team members first.</div>'}`,
    "Create project",
    async () => {
      const name = $("f1").value.trim();
      if (!name) return $("f1").focus();
      const members = checkedValues("newprojmember");
      if (S.role === "manager") members.push(S.me);
      if (
        await onServer(() =>
          Storage.addProject(id, { name, kind: $("f2").value, members }),
        )
      )
        closeSheet();
    },
  );
}
function delTx(id) {
  const t = S.tx.find((x) => x.id === id);
  if (!t || !canAccessProject(t.acc))
    return toast("You are not assigned to this project.");
  const reqId = Storage.newId();
  openSheet(
    `<h2 style="margin-top:0">Delete this entry?</h2><div class="mute">${isAdmin() ? "This can’t be undone." : "The admin has to approve this before it is removed."}</div><div class="acts"><button class="btn ghost" onclick="closeSheet()">Keep it</button><button class="btn bad" onclick="S._cb()">${isAdmin() ? "Delete" : "Ask admin"}</button></div>`,
    async () => {
      if (
        await onServer(() =>
          isAdmin()
            ? Storage.deleteTransaction(id)
            : Storage.requestDelete(reqId, id),
        )
      )
        closeSheet();
    },
  );
}
function delAcc(id) {
  if (!isOwner()) return toast("Only the admin can delete a project.");
  if ([...S.tx, ...S.rejected].some((t) => t.acc === id))
    return toast(
      "This project has entries, so it can't be deleted. Delete its entries first.",
    );
  openSheet(
    `<h2 style="margin-top:0">Delete this project?</h2><div class="mute">This can’t be undone.</div><div class="acts"><button class="btn ghost" onclick="closeSheet()">Keep it</button><button class="btn bad" onclick="S._cb()">Delete</button></div>`,
    async () => {
      if (await onServer(() => Storage.deleteProject(id))) closeSheet();
    },
  );
}

function srcView() {
  let h = `<div class="mute" style="margin:6px 0">Where money comes from. Link an entry to a source, or leave it unlinked.</div>`;
  if (!S.sources.length) h += `<div class="empty">No sources yet.</div>`;
  S.sources.forEach((s) => {
    const l = S.tx.filter((t) => t.src === s.id && canAccessProject(t.acc));
    const tot = l.reduce((a, t) => a + (t.type === "in" ? t.amt : -t.amt), 0);
    const accs = new Set(l.map((t) => t.acc)).size;
    h += `<div class="card"><div class="row"><div><b>${esc(s.name)}</b><div class="mute">${l.length} entries in ${accs} project${accs === 1 ? "" : "s"}</div></div><div><b>${money(tot)}</b></div></div>${isOwner() ? `<div style="text-align:right"><button class="link" style="color:var(--bad)" onclick="delSrc('${s.id}')">Remove</button></div>` : ""}</div>`;
  });
  return (
    h +
    (canManage()
      ? `<button class="btn fab" onclick="addSrc()">+ New source</button>`
      : "")
  );
}
function addSrc() {
  if (!canManage()) return toast("Only managers and above can add a source.");
  const id = Storage.newId();
  formSheet(
    "New source",
    `<label>Name</label><input id="f1" placeholder="Client payment, Bank loan…">`,
    "Add source",
    async () => {
      const n = $("f1").value.trim();
      if (!n) return $("f1").focus();
      if (await onServer(() => Storage.addSource(id, n))) closeSheet();
    },
  );
}
function delSrc(id) {
  if (!isOwner()) return toast("Only the admin can remove a source.");
  const used = S.tx.filter((t) => t.src === id).length;
  openSheet(
    `<h2 style="margin-top:0">Remove this source?</h2><div class="mute">${used ? `${used} entries use it. They stay, without a source.` : "No entries use it."}</div><div class="acts"><button class="btn ghost" onclick="closeSheet()">Keep it</button><button class="btn bad" onclick="S._cb()">Remove</button></div>`,
    async () => {
      if (await onServer(() => Storage.deleteSource(id))) closeSheet();
    },
  );
}
// What a change request would change, one line per value: "Amount: ₹500.00 → ₹450.00".
function changeLines(t, data) {
  const show = {
    type: ["Type", (v) => (v === "in" ? "Cash In" : "Cash Out")],
    amt: ["Amount", money],
    date: ["Date", fmtD],
    time: ["Time", String],
    note: ["Notes", String],
    cat: ["Category", String],
    mode: ["Payment", String],
    party: ["Paid to / from", (v) => S.parties.find((p) => p.id === v)?.name],
    src: ["Source", srcName],
    acc: ["Project", (v) => S.accounts.find((a) => a.id === v)?.name],
  };
  return Object.keys(data)
    .map((k) => {
      const [label, text] = show[k];
      const say = (v) => esc((v && text(v)) || "none");
      return `<div style="margin-top:6px">${label}: ${say(t[k])} → <b>${say(data[k])}</b></div>`;
    })
    .join("");
}

function reqView0() {
  const visibleReqs = S.reqs.filter((r) => {
    const t = S.tx.find((x) => x.id === r.tx);
    return t && canAccessProject(t.acc);
  });
  if (!visibleReqs.length)
    return `<div class="empty">Nothing waiting for approval.<br>Staff changes to existing entries show up here.</div>`;
  let h = isAdmin()
    ? ""
    : `<div class="mute" style="margin:6px 0">Only the admin can approve or decline.</div>`;
  visibleReqs.forEach((r) => {
    const t = S.tx.find((x) => x.id === r.tx);
    const a = S.accounts.find((x) => x.id === t.acc);
    h += `<div class="card"><div class="row"><b>${r.action === "delete" ? "Delete entry" : "Edit entry"}</b><span class="tag">${fmtD(r.date)}</span></div><div class="mute">${esc(a ? a.name : "")} · ${esc(t.note || "No note")} · ${t.type === "in" ? "+" : "−"}${money(t.amt)} · asked by ${esc(r.who)}</div>${r.action === "edit" ? changeLines(t, r.data) : ""}${isAdmin() ? `<div class="acts"><button class="btn ghost sm" onclick="resolve('${r.id}',false)">Decline</button><button class="btn sm" onclick="resolve('${r.id}',true)">Approve</button></div>` : ""}</div>`;
  });
  return h;
}
function resolve(id, ok) {
  if (!isAdmin())
    return toast("Only an admin or accountant can approve changes.");
  const r = S.reqs.find((x) => x.id === id);
  if (r) return onServer(() => Storage.decideRequest(r, ok));
}

function safeMath(expression) {
  const s = String(expression)
    .replace(/,/g, "")
    .replace(/[×]/g, "*")
    .replace(/[÷]/g, "/")
    .replace(/[−]/g, "-")
    .replace(/%/g, "/100")
    .trim();
  if (!s || !/^[0-9+\-*/().\s]+$/.test(s)) return NaN;
  let i = 0;
  function ws() {
    while (/\s/.test(s[i] || "")) i++;
  }
  function primary() {
    ws();
    if (s[i] === "+") {
      i++;
      return primary();
    }
    if (s[i] === "-") {
      i++;
      return -primary();
    }
    if (s[i] === "(") {
      i++;
      const v = expr();
      ws();
      if (s[i++] !== ")") throw 0;
      return v;
    }
    const m = s.slice(i).match(/^(?:\d+(?:\.\d*)?|\.\d+)/);
    if (!m) throw 0;
    i += m[0].length;
    return Number(m[0]);
  }
  function term() {
    let v = primary();
    for (;;) {
      ws();
      const op = s[i];
      if (op !== "*" && op !== "/") break;
      i++;
      const b = primary();
      if (op === "/" && b === 0) throw 0;
      v = op === "*" ? v * b : v / b;
    }
    return v;
  }
  function expr() {
    let v = term();
    for (;;) {
      ws();
      const op = s[i];
      if (op !== "+" && op !== "-") break;
      i++;
      const b = term();
      v = op === "+" ? v + b : v - b;
    }
    return v;
  }
  try {
    const v = expr();
    ws();
    return i === s.length && Number.isFinite(v)
      ? Math.round(v * 100000000) / 100000000
      : NaN;
  } catch (e) {
    return NaN;
  }
}

let E = {};
const ymd = (d) =>
  d.getFullYear() +
  "-" +
  String(d.getMonth() + 1).padStart(2, "0") +
  "-" +
  String(d.getDate()).padStart(2, "0");
function setT(ty) {
  E.type = ty;
  $("pin").className = "pill" + (ty === "in" ? " on-in" : "");
  $("pout").className = "pill" + (ty === "out" ? " on-out" : "");
  $("etitle").textContent = ty === "in" ? "Cash In" : "Cash Out";
  $("alab").textContent = ty === "in" ? "Cash In" : "Cash Out";
  $("alab").style.color = ty === "in" ? "var(--acc)" : "var(--bad)";
}
function setCatFromList(value) {
  const field = $("f7");
  if (value === "__custom__") {
    field.value = "";
    field.placeholder = "Type a new category";
    field.focus();
    return;
  }
  if (value) {
    field.value = value;
  } else {
    field.value = "";
    field.placeholder = "Selected category or type your own";
  }
}
function stepD(n) {
  const el = $("f5");
  const d = new Date((el.value || today()) + "T12:00:00");
  d.setDate(d.getDate() + n);
  el.value = ymd(d);
}
function evalAmt() {
  const v = safeMath($("f2").value);
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : NaN;
}
function calcShow() {
  const v = evalAmt();
  $("acalc").textContent =
    /[+*\/()]|\d\s*-/.test($("f2").value) && v > 0 ? "= " + money(v) : "";
}
function editTx(id) {
  const t = id ? S.tx.find((x) => x.id === id) : null;
  if (t && !canAccessProject(t.acc))
    return toast("You are not assigned to this project.");
  if (!t && V.acc && !canAccessProject(V.acc))
    return toast("You are not assigned to this project.");
  const n = new Date();
  const hm =
    String(n.getHours()).padStart(2, "0") +
    ":" +
    String(n.getMinutes()).padStart(2, "0");
  // E.photo: "" = no photo, "keep" = the one already saved, a data: URL = a new one.
  E = {
    id: Storage.newId(),
    type: t ? t.type : "in",
    t,
    photo: t && t.photo ? "keep" : "",
  };
  const cats = [...new Set(S.tx.map((x) => x.cat).filter(Boolean))];
  const srcs =
    `<option value="">No source</option>` +
    S.sources
      .map(
        (s) =>
          `<option value="${s.id}" ${t && t.src === s.id ? "selected" : ""}>${esc(s.name)}</option>`,
      )
      .join("");
  const staffEdit = t && !isAdmin();
  openSheet(
    `<div class="ebar"><button class="link" style="font-size:26px" onclick="closeSheet()" aria-label="Back">←</button><h2 id="etitle" style="margin:0"></h2></div>
  <div class="card"><div class="pills"><button class="pill" id="pin" onclick="setT('in')">Cash In</button><button class="pill" id="pout" onclick="setT('out')">Cash Out</button></div>
  <div class="drow"><button class="link" onclick="stepD(-1)" aria-label="Previous day">‹</button><input id="f5" type="date" value="${t ? t.date : today()}"><button class="link" onclick="stepD(1)" aria-label="Next day">›</button><input id="f6" type="time" value="${t && t.time ? t.time : hm}"></div>
  <label id="alab"></label><input id="f2" inputmode="decimal" placeholder="Amount, or type 500+250" oninput="calcShow()" value="${t ? t.amt : ""}"><div class="mute" id="acalc"></div>
  <label>Notes</label><input id="f3" value="${esc(t ? t.note : "")}" placeholder="What was it for?">
  <label>Description / Category</label><select id="f7pick" onchange="setCatFromList(this.value)"><option value="">Choose a category…</option>${[...new Set([...DC(), ...cats, ...(t && t.cat ? [t.cat] : [])])].map((c) => `<option value="${esc(c)}" ${t && t.cat === c ? "selected" : ""}>${esc(c)}</option>`).join("")}<option value="__custom__">＋ Enter a different category</option></select><input id="f7" value="${esc(t ? t.cat : "")}" placeholder="Selected category or type your own" autocomplete="off" style="margin-top:8px">
  ${bizFields(t)}<label>Source (optional)</label><select id="f4">${srcs}</select>
  ${staffEdit ? "" : `<label>Bill photo (optional)</label><div class="row" style="justify-content:flex-start"><button class="btn ghost sm" onclick="$('pfile').click()">Add photo</button><input type="file" id="pfile" accept="image/*" hidden onchange="pickPhoto(this.files[0])"><img id="pprev" alt="Bill" style="height:56px;border-radius:8px;display:none"><button class="link" id="prm" onclick="setPhoto('')" style="${E.photo ? "" : "display:none"}">Remove</button></div>`}</div>
  ${staffEdit ? `<div class="mute">Staff can’t change entries directly. The admin will review this change.</div>` : ""}
  <div class="mute" id="emsg" style="text-align:center"></div>
  <div class="acts ebtns">${t ? `<button class="btn" onclick="doSave(false)">${staffEdit ? "Send for approval" : "Save"}</button>` : `<button class="btn ghost" onclick="doSave(false)">Save and exit</button><button class="btn" onclick="doSave(true)">Save and continue</button>`}</div>`,
    null,
  );
  $("sheet").classList.add("full");
  setT(E.type);
  setPayMode(t && t.mode ? t.mode : "Cash");
  if (!t) $("f2").focus();
  if (E.photo === "keep" && !staffEdit) showSavedPhoto(t.id);
}
async function showSavedPhoto(txId) {
  try {
    const url = await Storage.photoUrl(txId);
    if (E.photo !== "keep" || E.t?.id !== txId || !$("pprev")) return;
    $("pprev").src = url;
    $("pprev").style.display = "";
  } catch (e) {
    console.warn("Bill preview failed", e);
  }
}
async function doSave(cont) {
  if (!canAccessProject(E.t ? E.t.acc : V.acc))
    return toast("You are not assigned to this project.");
  const amt = evalAmt();
  if (!(amt > 0)) {
    $("emsg").textContent = "Enter an amount greater than 0.";
    return $("f2").focus();
  }
  const d = {
    type: E.type,
    amt,
    note: $("f3").value.trim(),
    cat: $("f7").value.trim(),
    src: $("f4").value,
    date: $("f5").value || today(),
    time: $("f6").value,
    photo: E.photo,
    mode: $("paycash")?.classList.contains("cash-active") ? "Cash" : ($("f8").value || "Cash"),
    party: $("f9").value,
  };
  const t = E.t;
  let changed = true;
  $("emsg").textContent = "Saving…";
  const saved = await onServer(async () => {
    if (!t) await Storage.addTransaction(E.id, { ...d, acc: V.acc }, isAdmin());
    else if (isAdmin()) await Storage.updateTransaction(t.id, d);
    else changed = await Storage.requestEdit(E.id, t, d);
  });
  if (!saved) {
    $("emsg").textContent = "Not saved. Your entry is still here.";
    return;
  }
  if (!changed) {
    $("emsg").textContent = "Nothing was changed.";
    return;
  }
  if (cont) {
    E.id = Storage.newId();
    ["f2", "f3", "f7", "f7pick"].forEach((i) => ($(i).value = ""));
    setPhoto("");
    $("acalc").textContent = "";
    $("emsg").textContent = isAdmin()
      ? "Saved. Add the next entry."
      : "Sent for approval. Add the next entry.";
    $("f2").focus();
  } else {
    closeSheet();
    if (!isAdmin()) toast("Sent for approval.");
  }
}
const who = () => S.name || RL[S.role];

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
const passwordInput = (id, autocomplete) =>
  `<div class="pin-entry"><input id="${id}" type="password" autocomplete="${autocomplete}"><button class="btn ghost pin-toggle" type="button" onclick="togglePassword('${id}',this)">Show</button></div>`;
function togglePassword(id, btn) {
  const show = $(id).type === "password";
  $(id).type = show ? "text" : "password";
  btn.textContent = show ? "Hide" : "Show";
}

function pickPhoto(f) {
  if (!f) return;
  const r = new FileReader();
  r.onload = () => {
    const im = new Image();
    im.onload = () => {
      const k = Math.min(1, 700 / Math.max(im.width, im.height));
      const c = document.createElement("canvas");
      c.width = Math.round(im.width * k);
      c.height = Math.round(im.height * k);
      c.getContext("2d").drawImage(im, 0, 0, c.width, c.height);
      setPhoto(c.toDataURL("image/jpeg", 0.5));
    };
    im.src = r.result;
  };
  r.readAsDataURL(f);
}
function setPhoto(u) {
  E.photo = u;
  const p = $("pprev");
  if (!p) return;
  p.src = u;
  p.style.display = u ? "" : "none";
  $("prm").style.display = u ? "" : "none";
}
async function viewBill(id) {
  openSheet(
    `<div class="mute" id="billmsg">Loading the bill photo…</div><img id="billimg" alt="Bill" style="width:100%;border-radius:10px" hidden><div class="acts"><button class="btn" onclick="closeSheet()">Close</button></div>`,
    null,
  );
  try {
    const url = await Storage.photoUrl(id);
    const img = $("billimg");
    if (!img) return;
    img.onload = () => {
      img.hidden = false;
      $("billmsg").hidden = true;
    };
    img.onerror = () =>
      ($("billmsg").textContent = "The bill photo couldn't be loaded.");
    img.src = url;
  } catch (e) {
    if ($("billmsg"))
      $("billmsg").textContent = "The bill photo couldn't be loaded.";
  }
}
function exportRows() {
  const L = { site: "Site", person: "Person" };
  const r = S.tx
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((t) => {
      const a = S.accounts.find((x) => x.id === t.acc) || {};
      return {
        Account: a.name || "",
        "Account type": L[a.kind] || "Site",
        Date: t.date,
        Type: t.type === "in" ? "In" : "Out",
        Amount: t.amt,
        Note: t.note,
        Category: t.cat || "",
        Time: t.time || "",
        Party: (S.parties.find((p) => p.id === t.party) || {}).name || "",
        Mode: t.mode || "",
        Source: srcName(t.src) || "",
        "Added by": t.by,
      };
    });
  return r.length
    ? r
    : [
        {
          Account: "Site 1",
          "Account type": "Site",
          Date: today(),
          Type: "In",
          Amount: 100,
          Note: "Example row, delete it",
          Category: "",
          Time: "",
          Source: "",
          "Added by": "admin",
        },
      ];
}

function downloadBlob(filename, content, type) {
  const blob = new Blob([content], { type }),
    url = URL.createObjectURL(blob),
    a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
function csvCell(v) {
  const s = String(v ?? "");
  return '"' + s.replace(/"/g, '""') + '"';
}
function downloadCSV(filename, rows) {
  downloadBlob(
    filename,
    "\ufeff" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n"),
    "text/csv;charset=utf-8",
  );
}
function spreadsheetXML(rows) {
  const xml = (v) =>
    String(v ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;");
  return `<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Cash Book"><Table>${rows.map((r, i) => "<Row>" + r.map((v) => `<Cell><Data ss:Type="${typeof v === "number" ? "Number" : "String"}">${xml(v)}</Data></Cell>`).join("") + "</Row>").join("")}</Table></Worksheet></Workbook>`;
}
function exportDataRows() {
  const L = { site: "Project / site", person: "Other" };
  return [
    [
      "Project / account",
      "Account type",
      "Date",
      "Time",
      "Direction",
      "Amount",
      "Category",
      "Note",
      "Party",
      "Payment mode",
      "Source",
      "Added by",
      "Status",
    ],
    ...S.tx
      .slice()
      .sort((a, b) => a.date.localeCompare(b.date))
      .filter(
        (t) =>
          canAccessProject(t.acc) ||
          S.role === "admin" ||
          S.role === "accountant",
      )
      .map((t) => {
        const a = S.accounts.find((x) => x.id === t.acc) || {};
        return [
          a.name || "",
          L[a.kind] || "Project / site",
          t.date || "",
          t.time || "",
          t.type === "in" ? "In" : "Out",
          Number(t.amt) || 0,
          t.cat || "",
          t.note || "",
          (S.parties.find((p) => p.id === t.party) || {}).name || "",
          t.mode || "",
          srcName(t.src) || "",
          t.by || "",
          t.status || "ok",
        ];
      }),
  ];
}

function downloadImportTemplate() {
  const b64 =
    "UEsDBBQAAAAIAAOPiV1Gx01IlQAAAM0AAAAQAAAAZG9jUHJvcHMvYXBwLnhtbE3PTQvCMAwG4L9SdreZih6kDkQ9ip68zy51hbYpbYT67+0EP255ecgboi6JIia2mEXxLuRtMzLHDUDWI/o+y8qhiqHke64x3YGMsRoPpB8eA8OibdeAhTEMOMzit7Dp1C5GZ3XPlkJ3sjpRJsPiWDQ6sScfq9wcChDneiU+ixNLOZcrBf+LU8sVU57mym/8ZAW/B7oXUEsDBBQAAAAIAAOPiV2Z4VF77wAAACsCAAARAAAAZG9jUHJvcHMvY29yZS54bWzNks9OwzAMh18F5d467UQnoq4XECeQkJgE4hYl3hat+aPEqN3b04atE4IH4Bj7l8+fJbcqCOUjvkQfMJLBdDPa3iWhwoYdiIIASOqAVqZySripufPRSpqecQ9BqqPcI9ScN2CRpJYkYQYWYSGyrtVKqIiSfDzjtVrw4TP2GaYVYI8WHSWoygpYN08Mp7Fv4QqYYYTRpu8C6oWYq39icwfYOTkms6SGYSiHVc5NO1Tw/vz0mtctjEskncLpVzKCTgE37DL5bXX/sH1kXc3rpqjqgt9tq7W4bQRff8yuP/yuwtZrszP/2Pgi2LXw6y66L1BLAwQUAAAACAADj4ldmVycIxAGAACcJwAAEwAAAHhsL3RoZW1lL3RoZW1lMS54bWztWltz2jgUfu+v0Hhn9m0LxjaBtrQTc2l227SZhO1OH4URWI1seWSRhH+/RzYQy5YN7ZJNups8BCzp+85FR+foOHnz7i5i6IaIlPJ4YNkv29a7ty/e4FcyJBFBMBmnr/DACqVMXrVaaQDDOH3JExLD3IKLCEt4FMvWXOBbGi8j1uq0291WhGlsoRhHZGB9XixoQNBUUVpvXyC05R8z+BXLVI1lowETV0EmuYi08vlsxfza3j5lz+k6HTKBbjAbWCB/zm+n5E5aiOFUwsTAamc/VmvH0dJIgILJfZQFukn2o9MVCDINOzqdWM52fPbE7Z+Mytp0NG0a4OPxeDi2y9KLcBwE4FG7nsKd9Gy/pEEJtKNp0GTY9tqukaaqjVNP0/d93+ubaJwKjVtP02t33dOOicat0HgNvvFPh8Ouicar0HTraSYn/a5rpOkWaEJG4+t6EhW15UDTIABYcHbWzNIDll4p+nWUGtkdu91BXPBY7jmJEf7GxQTWadIZljRGcp2QBQ4AN8TRTFB8r0G2iuDCktJckNbPKbVQGgiayIH1R4Ihxdyv/fWXu8mkM3qdfTrOa5R/aasBp+27m8+T/HPo5J+nk9dNQs5wvCwJ8fsjW2GHJ247E3I6HGdCfM/29pGlJTLP7/kK6048Zx9WlrBdz8/knoxyI7vd9lh99k9HbiPXqcCzIteURiRFn8gtuuQROLVJDTITPwidhphqUBwCpAkxlqGG+LTGrBHgE323vgjI342I96tvmj1XoVhJ2oT4EEYa4pxz5nPRbPsHpUbR9lW83KOXWBUBlxjfNKo1LMXWeJXA8a2cPB0TEs2UCwZBhpckJhKpOX5NSBP+K6Xa/pzTQPCULyT6SpGPabMjp3QmzegzGsFGrxt1h2jSPHr+BfmcNQockRsdAmcbs0YhhGm78B6vJI6arcIRK0I+Yhk2GnK1FoG2camEYFoSxtF4TtK0EfxZrDWTPmDI7M2Rdc7WkQ4Rkl43Qj5izouQEb8ehjhKmu2icVgE/Z5ew0nB6ILLZv24fobVM2wsjvdH1BdK5A8mpz/pMjQHo5pZCb2EVmqfqoc0PqgeMgoF8bkePuV6eAo3lsa8UK6CewH/0do3wqv4gsA5fy59z6XvufQ9odK3NyN9Z8HTi1veRm5bxPuuMdrXNC4oY1dyzcjHVK+TKdg5n8Ds/Wg+nvHt+tkkhK+aWS0jFpBLgbNBJLj8i8rwKsQJ6GRbJQnLVNNlN4oSnkIbbulT9UqV1+WvuSi4PFvk6a+hdD4sz/k8X+e0zQszQ7dyS+q2lL61JjhK9LHMcE4eyww7ZzySHbZ3oB01+/ZdduQjpTBTl0O4GkK+A226ndw6OJ6YkbkK01KQb8P56cV4GuI52QS5fZhXbefY0dH758FRsKPvPJYdx4jyoiHuoYaYz8NDh3l7X5hnlcZQNBRtbKwkLEa3YLjX8SwU4GRgLaAHg69RAvJSVWAxW8YDK5CifEyMRehw55dcX+PRkuPbpmW1bq8pdxltIlI5wmmYE2eryt5lscFVHc9VW/Kwvmo9tBVOz/5ZrcifDBFOFgsSSGOUF6ZKovMZU77nK0nEVTi/RTO2EpcYvOPmx3FOU7gSdrYPAjK5uzmpemUxZ6by3y0MCSxbiFkS4k1d7dXnm5yueiJ2+pd3wWDy/XDJRw/lO+df9F1Drn723eP6bpM7SEycecURAXRFAiOVHAYWFzLkUO6SkAYTAc2UyUTwAoJkphyAmPoLvfIMuSkVzq0+OX9FLIOGTl7SJRIUirAMBSEXcuPv75Nqd4zX+iyBbYRUMmTVF8pDicE9M3JD2FQl867aJguF2+JUzbsaviZgS8N6bp0tJ//bXtQ9tBc9RvOjmeAes4dzm3q4wkWs/1jWHvky3zlw2zreA17mEyxDpH7BfYqKgBGrYr66r0/5JZw7tHvxgSCb/NbbpPbd4Ax81KtapWQrET9LB3wfkgZjjFv0NF+PFGKtprGtxtoxDHmAWPMMoWY434dFmhoz1YusOY0Kb0HVQOU/29QNaPYNNByRBV4xmbY2o+ROCjzc/u8NsMLEjuHti78BUEsDBBQAAAAIAAOPiV0FQMUs1wIAAFIIAAAYAAAAeGwvd29ya3NoZWV0cy9zaGVldDEueG1sjVZdc9owEPwrGr8XGxvTTAaYCR+ZZJIGJkzbZ2HOWBNZciU5hP76nmTHJcGGPACSdbu6XUt3jPZSvegMwJC3nAs99jJjimvf10kGOdU9WYDAlVSqnBqcqp2vCwV060A598MgGPo5ZcKbjNyzlZqMZGk4E7BSRJd5TtVhClzux17fe3/wzHaZsQ/8yaigO1iD+VmsFM78hmXLchCaSUEUpGPvpn+9GNp4F/CLwV4fjYlVspHyxU7ut2Mv8CyzAHJYF5zhXpFHjCweITUz4Bz5Bh6hiWGvsMKwsbeRxsjcrmOWhhp8lCr5F4TbEzhgLOZSnARXJDWplfinztdr5Nikjsfvmd86X9GnDdUwk/w325ps7F15ZAspLbl5lvs7qL2KLV8iuXbfZF/F9oceSUqN2dRgzCBnovqlb7XHR4DwqgMQ1oDwMyDuAEQ1IPoE6ExpUAMGXwXENcBJ9yvtzrg5NXQyUnJPlI1GNjtw7js0+sWEPYNro3CVIc5MVovn9fLp5pHMbtZ3ZLpcPox8g7x21U/wg3wNadiQhh10C2FAEaOo0NSdDU029pz3yANAQUwGBDMuc0EyvDBM7DQpRZJRsYNt78zOUbNz5OR07Y8ewEcah5qeRz1JA7oFNruwGehEscJdAZ/McOudVIcWnvl5nhnVGbkXLcDFF4DL0pwxbtAYN+ggCYNw+K0ffgv6bcZ1oZZYBPH1kcSmoCABvO7bNgsvEUwppyJpe2nzgRMfOQJbS18ncRAEI//12KHToP8RH5yIGyfiS06EbU50oWbukuKpL+gBi7NpM6ELu6a89eDN4xNVYXwi/TSoQ/qwkT68JD1qk96FWqYpSwD7V4HtpP0GXYAu3vAY6Na3PzyjrtJ/GjGIPzvgH5VGWhp5y7itUFU3iuruabvtD6p2DMsVx/6FnbL3Hd1VVZepJtgoXRmt2pwb2hoGygbgeiqxitQTW5mbvxGTf1BLAwQUAAAACAADj4ldS2t7+akCAABOBwAAGAAAAHhsL3dvcmtzaGVldHMvc2hlZXQyLnhtbI1VbVOjMBD+Kxm+Ky20nuPQzlTU0bvz2rHe3ecUtpAzJFwSit6vv01ArApVZkrzss+zuw/JblRL9aBzAEMeCy70zMuNKc98Xyc5FFQfyxIE7mylKqjBqcp8XSqgqQMV3A9GoxO/oEx488itrdQ8kpXhTMBKEV0VBVVP58BlPfPG3vPCHctyYxf8eVTSDNZgfpYrhTO/Y0lZAUIzKYiC7cxbjM8up9beGfxiUOu9MbGZbKR8sJObdOaNPMssgDytS87QV+gRI8vvsDUxcI58E4/QxLAdrNBs5m2kMbKw+xiloQaXtkr+A+F8Age0xVjKd8YNSUtqU/zbxut16dig9sfPkV85XVGnDdUQS/6bpSafeaceSWFLK27uZH0NrVYu+URy7d6kbmzHJx5JKo3RtGCMoGCi+aePrcZ7gOB0ABC0gOAtYDoACFtA+AYwGNKkBUw+C5i2AJe63+TuhLughs4jJWuirDWy2YFT36FRLybsGVwbhbsMcWa+ult+vYzvyYLEi/U1OV8uv0W+QWK77Sf4Q8KONehYgwG++5xp8nKDasY52QChWrNMQIrHjVBSKvkHjw5JK8VERlhRSmWOD/gNO7+hy2bIO0oAr2kc6vww6oc0oHtg8QfOQCeKle4G+CRG15lUTz08F4d5YqpzciN6gJefAC4rc0C4SSfcZIAkGAUnR+PgaDTuE24ItUh3VCSAVSgBvOhpn3pD2FX79VuOPsEmLu/QEdgqupuPR/hE/m5fnfdWLxavVJh2Kkw/UmHSp8IQKgasxoaUlUpyLFZ9IgxBb/G4KEZ537m7mB5IrEn9vUUYjN5m7++VBVoZecU4Om07R9h2DttpbqnKmNCEY+3GLnH8BelVU2GbCTYJV0KaEu+GOTY8UNYA97cSr1A7sVWpKwDz/1BLAwQUAAAACAADj4ld3aRzFbYCAADzCwAADQAAAHhsL3N0eWxlcy54bWzdVtuOmzAQ/RXEB5QQsihUCVKLGqlSW620+9BXJxhiyRdqzCrZr68HE8jFE+1W7UuJEuw5PmcuHkNWrTly+rSn1AQHwWW7DvfGNB+jqN3tqSDtB9VQaZFKaUGMneo6ahtNSdkCSfBoPpulkSBMhvlKdmIjTBvsVCfNOpyFUb6qlJwsSegMdikRNHghfB0WhLOtZv1aIhg/OvMcDDvFlQ6MDYWuwxgs7auDYzeDKAcdwaTSYIycB/e7HZZParre2tBmm/66u370tThb1t9au5xxfpmXNeSrhhhDtdzYSc/pjTdQMIyfj41NrNbkGM8fwjcTWsVZCS7r4jylebKIH770MmfUUbS/2ci3SpdUj7HH4cmUrzitjKVrVu/hblQTAWiMEnZQMlIrSfrEToxhYGV3lPMnaKef1YX2oQpcX3wtoSUCqN9paAMahk7GTUD/XM1pn8ku/kg2aNiLMp87m43s5786ZeijphU79PNDNfrH1Of/VD2e1OdX6qRp+PETZ7UU1FX2zQ7zFTnxgr3S7NV6g7beWQN1J+ZQXQW1+NsFjYYtPOuTiy4ZrQE8GdbhD3jg8Eki2HaMGyaH2Z6VJZU3zWLlDdnaJ9qFvl1f0op03DyP4Dqcxt9pyTqRjaseIa1h1TT+BociTscHifXFZEkPtCyGqT2GF+fRXUC4RqaHzy2CcRzmRwDD/GARYBzHwvz8T/ks0XwchsW29CJLlLNEOY7lQ4r+g/nxczJ7+TPNsiRJU6yiReGNoMDqlqbw9athsQED8wOe3ldrfLfxDrnfB9ie3usQLFO8E7FM8VoD4q8bMLLMv9uYH2Bgu4D1Dvj3+4Ge8nOSBHYViw07wTiSZRgCvejv0TRFqpPCx78/2ClJkizzI4D5I0gSDIHTiCNYBBADhiRJ/x68eh9Fp/dUNP3Nz38DUEsDBBQAAAAIAAOPiV2XirscwAAAABMCAAALAAAAX3JlbHMvLnJlbHOdkrluwzAMQH/F0J4wB9AhiDNl8RYE+QFWog/YEgWKRZ2/r9qlcZALGXk9PBLcHmlA7TiktoupGP0QUmla1bgBSLYlj2nOkUKu1CweNYfSQETbY0OwWiw+QC4ZZre9ZBanc6RXiFzXnaU92y9PQW+ArzpMcUJpSEszDvDN0n8y9/MMNUXlSiOVWxp40+X+duBJ0aEiWBaaRcnToh2lfx3H9pDT6a9jIrR6W+j5cWhUCo7cYyWMcWK0/jWCyQ/sfgBQSwMEFAAAAAgAA4+JXRfWK/2NAQAAkwMAAA8AAAB4bC93b3JrYm9vay54bWy1U21r2zAQ/iueCPRblWRrYCEOlHUvhbGFdfRrka1zfaukMyel6frrd7Ln1W2hjME+yXcnnreTNwfim4roprjzLsRStSl1a61j3YI38Zg6CDJpiL1JUvK1jh2DsbEFSN7p5Xy+0t5gUNvNiLVjPS0oQZ2QgjRz4xLhEB/muSxuMWKFDtPPUvXfDlThMaDHe7ClmqsitnT4RIz3FJJxFzWTc6VaDINL4IT1s/ZFFvndVLHvJFN9MyKkVKu5ADbIMfU3enwjGm9BLg/VPtEHdAn4zCT4yLTvMFxnGHGhJzb6HMZzCHHNfxMjNQ3WcEb13kNIQ44MLgsMscUuqiIYD6XaAUcKxmVLwnFuB3tJdE3C4jXKgM9tr/A/qmH6IessTidyli/IWfaBjSlZaDCA/SJQj6vf6Fd3Lvjjqz/Jm8pEQXOUdzvSyXpatBZCDmJ7NOZz9Gp2Onu9nr2frTZ6Av3PPIsnPKPzB6KTJ0T6sT8Bq3dc5KPHW745WbyVh7d37p30vobPZOz4psb/YfsLUEsDBBQAAAAIAAOPiV2N9yxatAAAAIkCAAAaAAAAeGwvX3JlbHMvd29ya2Jvb2sueG1sLnJlbHPFkk0KgzAQRq8ScoCO2tJFUVfduC1eIOj4g9GEzJTq7Wt1oYEuupGuwjch73swiR+oFbdmoKa1JMZeD5TIhtneAKhosFd0MhaH+aYyrlc8R1eDVUWnaoQoCK7g9gyZxnumyCeLvxBNVbUF3k3x7HHgL2B4GddRg8hS5MrVyImEUW9jguUITzNZiqxMpMvKUMK/hSJPKDpQiHjSSJvNmr3684H1PL/FrX2J69DfyeXjAN7PS99QSwMEFAAAAAgAA4+JXW6nJLweAQAAVwQAABMAAABbQ29udGVudF9UeXBlc10ueG1sxZTPTsMwDMZfpcp1ajJ24IDWXYAr7MALhNZdo+afYm90b4/bbpNAo2IqEpdGje3v5/iLsn47RsCsc9ZjIRqi+KAUlg04jTJE8BypQ3Ka+DftVNRlq3egVsvlvSqDJ/CUU68hNusnqPXeUvbc8Taa4AuRwKLIHsfEnlUIHaM1pSaOq4OvvlHyE0Fy5ZCDjYm44AShrhL6yM+AU93rAVIyFWRbnehFO85SnVVIRwsopyWu9Bjq2pRQhXLvuERiTKArbADIWTmKLqbJxBOG8Xs3mz/ITAE5c5tCRHYswe24syV9dR5ZCBKZ6SNeiCw9+3zQu11B9Us2j/cjpHbwA9WwzJ/xV48v+jf2sfrHPt5DaP/6qverdNr4M18N78nmE1BLAQIUAxQAAAAIAAOPiV1Gx01IlQAAAM0AAAAQAAAAAAAAAAAAAACAAQAAAABkb2NQcm9wcy9hcHAueG1sUEsBAhQDFAAAAAgAA4+JXZnhUXvvAAAAKwIAABEAAAAAAAAAAAAAAIABwwAAAGRvY1Byb3BzL2NvcmUueG1sUEsBAhQDFAAAAAgAA4+JXZlcnCMQBgAAnCcAABMAAAAAAAAAAAAAAIAB4QEAAHhsL3RoZW1lL3RoZW1lMS54bWxQSwECFAMUAAAACAADj4ldBUDFLNcCAABSCAAAGAAAAAAAAAAAAAAAgIEiCAAAeGwvd29ya3NoZWV0cy9zaGVldDEueG1sUEsBAhQDFAAAAAgAA4+JXUtre/mpAgAATgcAABgAAAAAAAAAAAAAAICBLwsAAHhsL3dvcmtzaGVldHMvc2hlZXQyLnhtbFBLAQIUAxQAAAAIAAOPiV3dpHMVtgIAAPMLAAANAAAAAAAAAAAAAACAAQ4OAAB4bC9zdHlsZXMueG1sUEsBAhQDFAAAAAgAA4+JXZeKuxzAAAAAEwIAAAsAAAAAAAAAAAAAAIAB7xAAAF9yZWxzLy5yZWxzUEsBAhQDFAAAAAgAA4+JXRfWK/2NAQAAkwMAAA8AAAAAAAAAAAAAAIAB2BEAAHhsL3dvcmtib29rLnhtbFBLAQIUAxQAAAAIAAOPiV2N9yxatAAAAIkCAAAaAAAAAAAAAAAAAACAAZITAAB4bC9fcmVscy93b3JrYm9vay54bWwucmVsc1BLAQIUAxQAAAAIAAOPiV1upyS8HgEAAFcEAAATAAAAAAAAAAAAAACAAX4UAABbQ29udGVudF9UeXBlc10ueG1sUEsFBgAAAAAKAAoAhAIAAM0VAAAAAA==";
  const raw = atob(b64),
    bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  const blob = new Blob([bytes], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob),
    a = document.createElement("a");
  a.href = url;
  a.download = "Cash_Book_Import_Template.xlsx";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function dataSheet() {
  openSheet(
    `<h2 style="margin-top:0">Export to Excel</h2><button class="btn" style="width:100%" onclick="dl('xls')">Download Excel file (.xls)</button><button class="btn ghost" style="width:100%;margin-top:8px" onclick="dl('csv')">Download CSV</button><div class="mute" id="dlmsg" style="margin-top:8px">Includes every entry you can see.</div><div class="acts"><button class="btn ghost" onclick="closeSheet()">Close</button></div>`,
    null,
  );
}
function dl(kind) {
  const rows = exportDataRows();
  if (kind === "csv") downloadCSV("cash-book.csv", rows);
  else
    downloadBlob(
      "cash-book.xls",
      spreadsheetXML(rows),
      "application/vnd.ms-excel;charset=utf-8",
    );
  const m = $("dlmsg");
  if (m) m.textContent = "Export prepared on this device.";
}

function parseCSV(text) {
  text = String(text || "").replace(/^\uFEFF/, "");
  const rows = [];
  let row = [],
    cell = "",
    q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q && c === '"' && text[i + 1] === '"') {
      cell += '"';
      i++;
    } else if (c === '"') q = !q;
    else if (c === "," && !q) {
      row.push(cell);
      cell = "";
    } else if ((c === "\n" || c === "\r") && !q) {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      if (row.some((x) => x !== "")) rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x !== "")) rows.push(row);
  return rows;
}
async function unzipXlsx(buf, onProgress = () => {}) {
  if (!buf || buf.byteLength < 22)
    throw new Error("The Excel workbook is empty or incomplete.");
  if (buf.byteLength > 20 * 1024 * 1024)
    throw new Error(
      "This workbook is larger than 20 MB. Please remove embedded images or split it into smaller workbooks before importing on Android.",
    );
  const dv = new DataView(buf),
    u8 = new Uint8Array(buf),
    dec = new TextDecoder("utf-8");
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65558); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0)
    throw new Error(
      "This is not a valid .xlsx workbook. Please open it in Excel and save it again as .xlsx.",
    );
  const count = dv.getUint16(eocd + 10, true),
    cd = dv.getUint32(eocd + 16, true);
  if (count > 600)
    throw new Error(
      "This workbook contains too many internal files to process safely on this phone.",
    );
  const files = {};
  let pos = cd,
    totalInflated = 0,
    seen = 0;
  const wanted = (n) =>
    n === "xl/workbook.xml" ||
    n === "xl/_rels/workbook.xml.rels" ||
    n === "xl/sharedStrings.xml" ||
    /^xl\/worksheets\/[^/]+\.xml$/i.test(n);
  for (let n = 0; n < count; n++) {
    if (n % 2 === 0) {
      onProgress(`Reading Excel archive… ${n + 1} of ${count}`);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    if (pos + 46 > u8.length || dv.getUint32(pos, true) !== 0x02014b50)
      throw new Error("The Excel workbook archive is damaged.");
    const method = dv.getUint16(pos + 10, true),
      csize = dv.getUint32(pos + 20, true),
      usize = dv.getUint32(pos + 24, true),
      nlen = dv.getUint16(pos + 28, true),
      elen = dv.getUint16(pos + 30, true),
      clen = dv.getUint16(pos + 32, true),
      off = dv.getUint32(pos + 42, true),
      name = dec.decode(u8.slice(pos + 46, pos + 46 + nlen));
    const next = pos + 46 + nlen + elen + clen;
    if (next > u8.length)
      throw new Error("The Excel workbook archive is damaged.");
    // Ignore images, thumbnails, themes, and other binary parts. They are not needed to read transaction cells.
    if (wanted(name)) {
      if (usize > 20 * 1024 * 1024 || totalInflated + usize > 35 * 1024 * 1024)
        throw new Error(
          "The workbook has too much worksheet data to safely import on this phone. Split it into smaller files.",
        );
      if (off + 30 > u8.length || dv.getUint32(off, true) !== 0x04034b50)
        throw new Error("The Excel workbook archive is damaged.");
      const lo =
        off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true);
      if (lo + csize > u8.length)
        throw new Error("The Excel workbook archive is damaged.");
      const compressed = u8.slice(lo, lo + csize);
      let data;
      if (method === 0) data = compressed;
      else if (method === 8) {
        if (!("DecompressionStream" in window))
          throw new Error(
            "This Android browser does not include the Excel decompression feature. Please update Chrome or Android System WebView, then try again.",
          );
        let ds;
        try {
          ds = new DecompressionStream("deflate-raw");
        } catch (e) {
          throw new Error(
            "This Android browser cannot decompress this Excel workbook. Please update Chrome or Android System WebView, then try again.",
          );
        }
        const stream = new Blob([compressed]).stream().pipeThrough(ds);
        data = new Uint8Array(await new Response(stream).arrayBuffer());
      } else
        throw new Error(
          "This workbook uses an unsupported compression method. Save it again as a standard .xlsx file.",
        );
      if (usize && data.byteLength !== usize)
        throw new Error(
          "One part of the Excel workbook could not be decompressed correctly.",
        );
      totalInflated += data.byteLength;
      files[name] = dec.decode(data);
      seen++;
    }
    pos = next;
  }
  if (!files["xl/workbook.xml"] || !files["xl/_rels/workbook.xml.rels"])
    throw new Error("This file is not a standard Excel .xlsx workbook.");
  return files;
}
function xmlDoc(t, label) {
  const d = new DOMParser().parseFromString(t || "", "application/xml");
  if (d.querySelector("parsererror"))
    throw new Error(
      "Excel " +
        (label || "worksheet") +
        " XML is damaged. Open the workbook in Excel and save it again.",
    );
  return d;
}
function resolveSheetPath(target) {
  if (!target) return "";
  const parts = (
      target.startsWith("/") ? target.slice(1) : "xl/" + target
    ).split("/"),
    out = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  return out.join("/");
}
async function parseXlsx(file, onProgress = () => {}) {
  onProgress("Opening Excel workbook…");
  const z = await unzipXlsx(await file.arrayBuffer(), onProgress),
    wb = xmlDoc(z["xl/workbook.xml"], "workbook"),
    rels = xmlDoc(z["xl/_rels/workbook.xml.rels"], "relationships"),
    shared = [];
  if (z["xl/sharedStrings.xml"]) {
    const d = xmlDoc(z["xl/sharedStrings.xml"], "shared strings");
    d.querySelectorAll("si").forEach((si) =>
      shared.push(
        [...si.querySelectorAll("t")].map((t) => t.textContent).join(""),
      ),
    );
  }
  const relmap = {};
  rels
    .querySelectorAll("Relationship")
    .forEach((r) => (relmap[r.getAttribute("Id")] = r.getAttribute("Target")));
  const sheets = [];
  const sheetNodes = wb.getElementsByTagNameNS("*", "sheet");
  for (const sh of sheetNodes) {
    const name = sh.getAttribute("name") || "Sheet " + (sheets.length + 1),
      rid =
        sh.getAttribute("r:id") ||
        sh.getAttributeNS(
          "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
          "id",
        );
    const path = resolveSheetPath(relmap[rid] || "");
    const xml = z[path];
    if (!xml) continue;
    const doc = xmlDoc(xml, "worksheet " + name),
      rows = [];
    const rowNodes = doc.getElementsByTagNameNS("*", "row");
    Array.from(rowNodes).forEach((row) => {
      const cells = [];
      Array.from(row.getElementsByTagNameNS("*", "c")).forEach((c) => {
        const ref = c.getAttribute("r") || "",
          letters = (ref.match(/[A-Z]+/i) || ["A"])[0].toUpperCase();
        let col = 0;
        for (const ch of letters) col = col * 26 + ch.charCodeAt(0) - 64;
        col--;
        let v = c.querySelector("v")?.textContent ?? "";
        const typ = c.getAttribute("t");
        if (typ === "s") v = shared[Number(v)] ?? "";
        else if (typ === "inlineStr")
          v = [...c.querySelectorAll("is t")]
            .map((t) => t.textContent)
            .join("");
        else if (typ === "b") v = v === "1";
        else if (typ !== "str" && v !== "" && Number.isFinite(Number(v)))
          v = Number(v);
        cells[col] = v;
      });
      rows.push(cells.map((x) => x ?? ""));
    });
    sheets.push({ name, rows });
    onProgress(
      `Reading worksheet ${sheets.length} of ${sheetNodes.length}: ${name}`,
    );
    // Yield between worksheets so lower-memory Android devices can paint and reclaim temporary memory.
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  onProgress(
    `Finished reading ${sheets.length} worksheets. Preparing preview…`,
  );
  return sheets;
}
function rowsToEntries(rows, sheetName) {
  if (!Array.isArray(rows) || rows.length < 2)
    return { entries: [], skipped: 0, hasProjectColumn: false };
  const norm = (x) =>
    String(x ?? "")
      .replace(/^\uFEFF/, "")
      .trim()
      .toLowerCase()
      .replace(/[\s_\-]+/g, " ");
  const aliases = {
    project: [
      "project",
      "project name",
      "project / account",
      "account",
      "account name",
      "site",
      "site name",
    ],
    amount: ["amount", "amt", "value", "transaction amount", "total amount"],
    date: [
      "date",
      "transaction date",
      "voucher date",
      "entry date",
      "payment date",
    ],
    type: ["type", "direction", "transaction type", "dr/cr", "dr cr", "in/out"],
    note: [
      "note",
      "notes",
      "details",
      "particulars",
      "narration",
      "remark",
      "remarks",
      "description of transaction",
    ],
    category: [
      "category",
      "description",
      "description / category",
      "expense head",
      "ledger head",
      "account head",
      "particulars category",
    ],
    cashin: [
      "cash in",
      "cashin",
      "received",
      "credit",
      "deposit",
      "income",
      "receipt",
      "amount received",
      "money in",
    ],
    cashout: [
      "cash out",
      "cashout",
      "paid",
      "debit",
      "withdrawal",
      "expense",
      "payment",
      "amount paid",
      "money out",
    ],
    time: ["time", "transaction time"],
    mode: ["payment mode", "mode"],
    party: ["party", "vendor", "paid to", "received from", "name of party"],
    source: ["source", "source name", "payment source"],
  };
  let hi = -1,
    heads = [];
  for (let i = 0; i < Math.min(rows.length, 50); i++) {
    const h = (rows[i] || []).map(norm),
      hasDate = h.some((x) => aliases.date.includes(x));
    const hasAmount = h.some((x) => aliases.amount.includes(x)),
      hasIn = h.some((x) => aliases.cashin.includes(x)),
      hasOut = h.some((x) => aliases.cashout.includes(x));
    if (hasDate && (hasAmount || hasIn || hasOut)) {
      hi = i;
      heads = h;
      break;
    }
  }
  if (hi < 0)
    return {
      entries: [],
      skipped: Math.max(0, rows.length - 1),
      hasProjectColumn: false,
    };
  const idx = (k) => heads.findIndex((h) => aliases[k].includes(h));
  const pi = idx("project"),
    mi = idx("amount"),
    di = idx("date"),
    ti = idx("type"),
    ni = idx("note"),
    ci = idx("category"),
    ii = idx("cashin"),
    oi = idx("cashout"),
    timei = idx("time"),
    modei = idx("mode"),
    partyi = idx("party"),
    sourcei = idx("source");
  const num = (v) => {
    if (v == null || v === "") return 0;
    let s = String(v).trim(),
      neg = /^\(.*\)$/.test(s) || /^−/.test(s) || /^-/.test(s);
    s = s
      .replace(/[()]/g, "")
      .replace(/[₹$€£,\s]/g, "")
      .replace(/[−]/g, "-")
      .replace(/[^0-9.\-]/g, "");
    const n = Number(s);
    return Number.isFinite(n) ? (neg ? -1 : 1) * Math.abs(n) : 0;
  };
  const out = [];
  let skipped = 0;
  for (const r of rows.slice(hi + 1)) {
    if (!r || !r.some((v) => String(v ?? "").trim() !== "")) continue;
    const date = cellDate(r[di]);
    if (!date) {
      skipped++;
      continue;
    }
    const base = {
      name: pi >= 0 ? String(r[pi] ?? "").trim() : "",
      note: ni >= 0 ? String(r[ni] ?? "").trim() : "",
      cat: ci >= 0 ? String(r[ci] ?? "").trim() : "",
      time: timei >= 0 ? String(r[timei] ?? "").trim() : "",
      mode: modei >= 0 ? String(r[modei] ?? "").trim() : "",
      party: partyi >= 0 ? String(r[partyi] ?? "").trim() : "",
      source: sourcei >= 0 ? String(r[sourcei] ?? "").trim() : "",
    };
    if (ii >= 0 || oi >= 0) {
      const inc = ii >= 0 ? num(r[ii]) : 0,
        paid = oi >= 0 ? num(r[oi]) : 0;
      if (inc > 0) out.push({ ...base, amt: r2(inc), date, type: "in" });
      if (paid > 0) out.push({ ...base, amt: r2(paid), date, type: "out" });
    } else {
      const raw = mi >= 0 ? num(r[mi]) : 0;
      if (!raw) {
        skipped++;
        continue;
      }
      const direction = ti >= 0 ? norm(r[ti]) : "";
      const isOut = /^(out|expense|debit|dr|paid|payment|cash out)$/.test(
        direction,
      );
      const isIn = /^(in|income|credit|cr|received|receipt|cash in)$/.test(
        direction,
      );
      const type = isOut ? "out" : isIn ? "in" : raw < 0 ? "out" : "in";
      out.push({ ...base, amt: r2(Math.abs(raw)), date, type });
    }
  }
  return { entries: out, skipped, hasProjectColumn: pi >= 0 };
}
function cellDate(v) {
  if (typeof v === "number" && Number.isFinite(v) && v > 0 && v < 2958466) {
    const d = new Date(Date.UTC(1899, 11, 30) + v * 86400000);
    return (
      d.getUTCFullYear() +
      "-" +
      String(d.getUTCMonth() + 1).padStart(2, "0") +
      "-" +
      String(d.getUTCDate()).padStart(2, "0")
    );
  }
  if (v instanceof Date && !isNaN(v)) {
    const d = new Date(v.getTime());
    return (
      d.getFullYear() +
      "-" +
      String(d.getMonth() + 1).padStart(2, "0") +
      "-" +
      String(d.getDate()).padStart(2, "0")
    );
  }
  const s = String(v ?? "").trim();
  if (!s) return "";
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) {
    const y = +m[1],
      mo = +m[2],
      d = +m[3];
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31)
      return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    return "";
  }
  // Indian ledgers commonly use DD/MM/YYYY or DD-MM-YYYY.
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (m) {
    const d = +m[1],
      mo = +m[2],
      y = +m[3];
    if (d >= 1 && d <= 31 && mo >= 1 && mo <= 12)
      return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    return "";
  }
  const p = new Date(s);
  if (!isNaN(p))
    return (
      p.getFullYear() +
      "-" +
      String(p.getMonth() + 1).padStart(2, "0") +
      "-" +
      String(p.getDate()).padStart(2, "0")
    );
  return "";
}

async function readImportFile(file) {
  if (!isOwner()) return toast("Only the admin can import transactions.");
  if (!file) return;
  const m = $("impmsg"),
    b = $("impbtn"),
    target = $("imptarget");
  b.disabled = true;
  target.innerHTML = "";
  S._importRows = null;
  S._importSheets = [];
  m.textContent = "Starting import… please keep the app open.";
  await new Promise((resolve) => setTimeout(resolve, 30));
  try {
    if (file.size > 20 * 1024 * 1024)
      throw new Error(
        "This file is larger than 20 MB. On Android, split large workbooks into smaller files and try again.",
      );
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    let sheets = [];
    if (ext === "csv")
      sheets = [
        {
          name: file.name.replace(/\.csv$/i, ""),
          rows: parseCSV((await file.text()).replace(/^\uFEFF/, "")),
        },
      ];
    else if (ext === "xlsx")
      sheets = await parseXlsx(file, (msg) => {
        m.textContent = msg;
      });
    else if (ext === "xls")
      throw new Error(
        "This is the older .xls format. Please open it in Excel or LibreOffice and use Save As → .xlsx. The app can then import it directly without CSV conversion.",
      );
    else throw new Error("Choose an Excel .xlsx workbook or a .csv file.");
    if (!sheets.length)
      throw new Error("No worksheets were found in this workbook.");
    const usable = sheets
      .map((sh) => {
        const parsed = rowsToEntries(sh.rows, sh.name);
        return {
          name: sh.name,
          rows: parsed.entries,
          skipped: parsed.skipped,
          hasProjectColumn: parsed.hasProjectColumn,
        };
      })
      .filter((sh) => sh.rows.length);
    if (!usable.length)
      throw new Error(
        "No transactions were found. Each sheet needs a date and either an Amount column or Cash In / Cash Out columns.",
      );
    const total = usable.reduce((n, sh) => n + sh.rows.length, 0),
      skipped = usable.reduce((n, sh) => n + sh.skipped, 0);
    if (total > 20000)
      throw new Error(
        "This workbook contains more than 20,000 transaction rows. Split it into smaller workbooks to keep Android responsive.",
      );
    S._importSheets = usable;
    S._importRows = usable.flatMap((sh) =>
      sh.rows.map((x) => ({ ...x, _sheet: sh.name })),
    );
    const opts = S.accounts
      .filter((a) => canAccessProject(a.id))
      .map((a) => `<option value="${a.id}">${esc(a.name)}</option>`)
      .join("");
    target.innerHTML = usable
      .map(
        (sh, i) =>
          `<div class="card" style="padding:10px;margin:8px 0"><b>${esc(sh.name)}</b><div class="mute">${sh.rows.length} transaction entries${sh.skipped ? ` · ${sh.skipped} rows skipped (blank or invalid date/amount)` : ""}</div>${sh.hasProjectColumn ? '<div class="mute">A Project column was found; its row values will determine the destination project.</div>' : `<label>Import this sheet into project</label><select class="impsheetproj" data-sheet="${i}" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:10px"><option value="__new__" selected>Create or reuse project “${esc(sh.name)}”</option>${opts}</select>`}</div>`,
      )
      .join("");
    const sample = S._importRows
      .slice(0, 5)
      .map(
        (x) =>
          `<tr><td>${esc(x.date)}</td><td>${esc(x._sheet)}</td><td>${esc(x.type === "in" ? "Cash In" : "Cash Out")}</td><td style="text-align:right">${money(x.amt)}</td><td>${esc(x.cat || x.note || "")}</td></tr>`,
      )
      .join("");
    target.insertAdjacentHTML(
      "beforeend",
      `<div class="card" style="overflow:auto"><b>Preview · first ${Math.min(5, total)} entries</b><table style="width:100%;border-collapse:collapse;font-size:13px;margin-top:8px"><thead><tr><th align="left">Date</th><th align="left">Sheet</th><th align="left">Type</th><th align="right">Amount</th><th align="left">Description</th></tr></thead><tbody>${sample}</tbody></table></div>`,
    );
    m.textContent = `Ready: ${usable.length} worksheet(s), ${total} transactions${skipped ? `, ${skipped} rows skipped` : ""}. Review the preview and project assignments before importing.`;
    b.disabled = false;
  } catch (e) {
    m.textContent =
      e?.message || "Could not read this file. Try saving it again as .xlsx.";
    b.disabled = true;
    console.warn("Import failed", e);
  }
}
function commitImport() {
  if (!isOwner()) return toast("Only the admin can import transactions.");
  const importButton = $("impbtn");
  if (importButton?.dataset.busy === "1") return;
  if (importButton) {
    importButton.dataset.busy = "1";
    importButton.disabled = true;
    importButton.textContent = "Importing…";
  }
  const parsed = S._importRows;
  if (!Array.isArray(parsed) || !parsed.length) {
    if (importButton) {
      importButton.dataset.busy = "";
      importButton.disabled = true;
      importButton.textContent = "Import transactions";
    }
    return toast(
      "No transactions are ready to import. Please select the workbook again.",
    );
  }
  try {
    const selects = [...document.querySelectorAll(".impsheetproj")],
      mapping = {};
    S._importSheets.forEach((sh) => {
      const sel = selects.find(
        (x) => Number(x.dataset.sheet) === S._importSheets.indexOf(sh),
      );
      mapping[sh.name] = sel?.value || "__new__";
    });
    const stagedProjects = [],
      stagedTx = [],
      projectCache = {};
    const findOrCreate = (name) => {
      const clean = String(name || "").trim() || "Imported Project";
      const key = clean.toLowerCase();
      let a =
        projectCache[key] ||
        S.accounts.find((z) => z.name.toLowerCase() === key) ||
        stagedProjects.find((z) => z.name.toLowerCase() === key);
      if (!a) {
        a = {
          id: uid(),
          name: clean,
          kind: "site",
        };
        stagedProjects.push(a);
      }
      projectCache[key] = a;
      return a;
    };
    const sheetMap = {};
    for (const sh of S._importSheets) {
      if (sh.hasProjectColumn) continue;
      const choice = mapping[sh.name];
      if (choice && choice !== "__new__") {
        const a = S.accounts.find((z) => z.id === choice);
        if (!a || !canAccessProject(a.id))
          throw new Error(
            "One selected destination project is no longer available. Please choose it again.",
          );
        sheetMap[sh.name] = a;
      } else sheetMap[sh.name] = findOrCreate(sh.name);
    }
    const existing = new Set(
      S.tx.map((t) => {
        const a = S.accounts.find((x) => x.id === t.acc);
        return [
          t.acc,
          t.date,
          t.time || "",
          t.type,
          Number(t.amt).toFixed(2),
          (t.note || "").trim().toLowerCase(),
          (t.cat || "").trim().toLowerCase(),
          (t.mode || "").trim().toLowerCase(),
        ].join("|");
      }),
    );
    const stagedKeys = new Set();
    let duplicates = 0;
    for (const x of parsed) {
      const sh = S._importSheets.find((z) => z.name === x._sheet);
      const a = sh?.hasProjectColumn
        ? findOrCreate(x.name || x._sheet)
        : sheetMap[x._sheet] || findOrCreate(x._sheet);
      if (!canAccessProject(a.id) && !stagedProjects.some((z) => z.id === a.id))
        throw new Error(
          "You do not have access to one of the selected projects.",
        );
      const key = [
        a.id,
        x.date,
        x.time || "",
        x.type,
        Number(x.amt).toFixed(2),
        (x.note || "").trim().toLowerCase(),
        (x.cat || "").trim().toLowerCase(),
        (x.mode || "").trim().toLowerCase(),
      ].join("|");
      if (existing.has(key) || stagedKeys.has(key)) {
        duplicates++;
        continue;
      }
      stagedKeys.add(key);
      stagedTx.push({
        id: uid(),
        acc: a.id,
        amt: Number(x.amt),
        type: x.type,
        date: x.date,
        note: x.note || "",
        cat: x.cat || "",
        time: x.time || "",
        mode: x.mode || "",
        by: who(),
        status: "ok",
        _importParty: x.party || "",
        _importSource: x.source || "",
      });
    }
    if (!stagedTx.length) {
      toast("There are no valid transactions to import.");
      return;
    }
    S.accounts.push(...stagedProjects);
    const partyMap = new Map(
      S.parties.map((p) => [String(p.name || "").toLowerCase(), p]),
    );
    const sourceMap = new Map(
      S.sources.map((x) => [String(x.name || "").toLowerCase(), x]),
    );
    stagedTx.forEach((t) => {
      if (t._importParty) {
        const k = t._importParty.toLowerCase();
        let p = partyMap.get(k);
        if (!p) {
          p = { id: uid(), name: t._importParty, type: "Other" };
          S.parties.push(p);
          partyMap.set(k, p);
        }
        t.party = p.id;
      }
      if (t._importSource) {
        const k = t._importSource.toLowerCase();
        let src = sourceMap.get(k);
        if (!src) {
          src = { id: uid(), name: t._importSource };
          S.sources.push(src);
          sourceMap.set(k, src);
        }
        t.src = src.id;
      }
      delete t._importParty;
      delete t._importSource;
    });
    S.tx.push(...stagedTx);
    delete S._importRows;
    delete S._importSheets;
    closeSheet();
    save();
    toast(
      `Imported ${stagedTx.length} transactions into ${new Set(stagedTx.map((t) => t.acc)).size} project(s)${duplicates ? `; skipped ${duplicates} possible duplicate(s)` : ""}.`,
    );
  } catch (e) {
    if (importButton) {
      importButton.dataset.busy = "";
      importButton.disabled = false;
      importButton.textContent = "Try import again";
    }
    toast(
      e?.message || "Import could not be completed. No new entries were saved.",
    );
    console.warn("Import commit failed", e);
  }
}

const _todayISO = ymd(new Date());
const F = {
  q: "",
  p: "all",
  dayDate: _todayISO,
  weekDate: _todayISO,
  monthValue: _todayISO.slice(0, 7),
  yearValue: String(new Date().getFullYear()),
};

const r2 = (x) => Math.round(x * 100) / 100;
function ev(s) {
  return safeMath(s);
}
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
function periodRange() {
  if (F.p === "day" && /^\d{4}-\d{2}-\d{2}$/.test(F.dayDate || ""))
    return [F.dayDate, F.dayDate];
  if (F.p === "week") {
    const d = new Date((F.weekDate || ymd(new Date())) + "T12:00:00");
    if (isNaN(d)) return ["", ""];
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    const end = new Date(d);
    end.setDate(end.getDate() + 6);
    return [ymd(d), ymd(end)];
  }
  if (F.p === "month" && /^\d{4}-\d{2}$/.test(F.monthValue || "")) {
    const [y, m] = F.monthValue.split("-").map(Number);
    return [`${F.monthValue}-01`, ymd(new Date(y, m, 0))];
  }
  if (F.p === "year" && /^\d{4}$/.test(F.yearValue || ""))
    return [`${F.yearValue}-01-01`, `${F.yearValue}-12-31`];
  return ["", ""];
}
function filteredTx(acc) {
  const q = String(F.q || "")
      .trim()
      .toLowerCase(),
    [from, to] = periodRange();
  return S.tx
    .filter((t) => {
      const belongs = acc ? t.acc === acc : inMode(t.acc);
      const key = dateKey(t.date);
      const inPeriod = !from || (key && key >= from && key <= to);
      const matches =
        !q ||
        [
          t.note,
          t.cat,
          (S.accounts.find((a) => a.id === t.acc) || {}).name,
          srcName(t.src),
          t.date,
          key,
          key ? fmtD(key) : "",
          String(t.amt),
          t.by,
        ]
          .join(" ")
          .toLowerCase()
          .includes(q);
      return belongs && inPeriod && matches;
    })
    .sort((a, b) =>
      (dateKey(b.date) + (b.time || "")).localeCompare(
        dateKey(a.date) + (a.time || ""),
      ),
    );
}
function accView() {
  const a = S.accounts.find((x) => x.id === V.acc);
  return `${listBlock(a.id)}<div class="card project-team-compact"><div class="row"><b>Project team</b>${isOwner() ? `<button class="link" onclick="manageProjectTeam('${a.id}')">Manage</button>` : ""}</div><div class="project-members">${projectMembers(a.id)
    .map((m) => `<span class="tag">${esc(m.name)} · ${RL[m.role]}</span>`)
    .join("") || '<span class="mute">No assigned members</span>'}</div></div><div class="project-delete">${isOwner() ? `<button class="link" style="color:var(--bad)" onclick="delAcc('${a.id}')">Delete this project</button>` : ""}</div>`;
}
function setP(p) {
  F.p = p;
  render();
}
function setFilterValue(k, v) {
  F[k] = v;
  render();
}
function drawList() {
  const l = $("lst");
  if (l) {
    window.RKUI?.disposeTable();
    const acc = V.tab === "acc" ? V.acc : null;
    const entries = filteredTx(acc);
    updateLedgerTotals(entries);
    l.innerHTML = listHtml(acc, entries);
    window.RKUI?.enhanceTable();
  }
}
function listBlock(acc) {
  const periodPicker =
    F.p === "day"
      ? `<label>Select date</label><input type="date" value="${esc(F.dayDate)}" onchange="setFilterValue('dayDate',this.value)">`
      : F.p === "week"
        ? `<label>Choose any date in the week</label><input type="date" value="${esc(F.weekDate)}" onchange="setFilterValue('weekDate',this.value)"><div class="mute">The full Monday–Sunday week will be shown.</div>`
        : F.p === "month"
          ? `<label>Select month</label><input type="month" value="${esc(F.monthValue)}" onchange="setFilterValue('monthValue',this.value)">`
          : F.p === "year"
            ? `<label>Select year</label><input type="number" inputmode="numeric" min="1900" max="2100" step="1" value="${esc(F.yearValue)}" onchange="setFilterValue('yearValue',this.value)">`
            : "";
  const entries = filteredTx(acc);
  return `${ledgerSummary(entries)}<div class="card ledger-filters"><div class="ledger-toolbar"><input id="fq" type="search" aria-label="Search transactions" placeholder="Search name, note or date" value="${esc(F.q)}" oninput="F.q=this.value;drawList()">${acc ? `<button class="btn ledger-add" onclick="editTx()">+ Add entry</button>` : `<button class="btn ledger-add" onclick="chooseEntryProject()">+ New entry</button>`}</div><div class="chips ledger-periods">${[
    ["day", "Daily"],
    ["week", "Weekly"],
    ["month", "Monthly"],
    ["year", "Yearly"],
    ["all", "All data"],
  ]
    .map(
      (p) =>
        `<button class="${F.p === p[0] ? "on" : ""}" onclick="setP('${p[0]}')">${p[1]}</button>`,
    )
    .join("")}</div>${periodPicker}</div><div id="lst">${listHtml(acc, entries)}</div>`;
}
function ledgerTotalsHtml(entries) {
  const i = sumT(entries, "in"), o = sumT(entries, "out");
  return three(i, o, i - o);
}
function ledgerSummary(entries) {
  return `<div class="card sum ledger-summary"><div class="ledger-summary-caption">Approved totals for matching entries</div><div id="ledger-totals" aria-live="polite">${ledgerTotalsHtml(entries)}</div></div>`;
}
function updateLedgerTotals(entries) {
  const el = $("ledger-totals");
  if (el) el.innerHTML = ledgerTotalsHtml(entries);
}
function listHtml(acc, l = filteredTx(acc)) {
  const grouped = {};
  l.forEach((t) => {
    const k = dateKey(t.date) || "Undated";
    (grouped[k] || (grouped[k] = [])).push(t);
  });
  const rows = Object.keys(grouped)
    .sort((a, b) => b.localeCompare(a))
    .map(
      (day) =>
        `<div class="day-heading">${day === "Undated" ? "Undated" : fmtD(day)}</div>${grouped[day].map((t) => txRow(t, !acc)).join("")}`,
    )
    .join("");
  return `<div class="ledger-shell"><div id="rk-ledger" class="ledger-table" hidden></div><div class="card tx-groups">${l.length ? rows : '<div class="empty">No entries found for this period.</div>'}</div></div>`;
}

let reportRange = "month";
function reportRows() {
  const now = today(),
    from =
      reportRange === "all"
        ? "0000-01-01"
        : reportRange === "year"
          ? now.slice(0, 4) + "-01-01"
          : reportRange === "week"
            ? (() => {
                const d = new Date();
                d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
                return ymd(d);
              })()
            : now.slice(0, 8) + "01";
  return S.tx.filter(
    (t) =>
      inMode(t.acc) &&
      t.status !== "pending" &&
      t.date >= from &&
      t.date <= now,
  );
}
function reportView() {
  const l = reportRows(),
    inc = sumT(l, "in"),
    out = sumT(l, "out"),
    projects = acctsM()
      .map((a) => {
        const rows = l.filter((t) => t.acc === a.id);
        return {
          name: a.name,
          in: sumT(rows, "in"),
          out: sumT(rows, "out"),
          balance: sumT(rows, "in") - sumT(rows, "out"),
          count: rows.length,
        };
      })
      .filter((x) => x.count || x.in || x.out)
      .sort((a, b) => b.out - a.out);
  const cats = {};
  l.filter((t) => t.type === "out").forEach((t) => {
    const k = t.cat || "Uncategorised";
    cats[k] = (cats[k] || 0) + t.amt;
  });
  const max = Math.max(1, ...Object.values(cats));
  return `<div class="card"><div class="row"><div><b>Financial overview</b><div class="mute">Approved entries only · ${l.length} transactions</div></div><select style="width:auto;min-width:110px" onchange="reportRange=this.value;render()"><option value="week" ${reportRange === "week" ? "selected" : ""}>This week</option><option value="month" ${reportRange === "month" ? "selected" : ""}>This month</option><option value="year" ${reportRange === "year" ? "selected" : ""}>This year</option><option value="all" ${reportRange === "all" ? "selected" : ""}>All time</option></select></div></div>
  <div class="report-grid"><div class="kpi"><span>Money in</span><b class="in">${money(inc)}</b></div><div class="kpi"><span>Money out</span><b class="out">${money(out)}</b></div><div class="kpi"><span>Net cash flow</span><b>${money(inc - out)}</b></div><div class="kpi"><span>Transactions</span><b>${l.length}</b></div></div>
  <div class="analytics-grid report-charts"><section class="panel"><div class="panel-heading"><div><h2>Project cash flow</h2><p class="mute">Income and expenditure for selected period</p></div><div class="chart-legend"><span><i class="legend-in"></i> Cash in</span><span><i class="legend-out"></i> Cash out</span></div></div><div id="rk-project-chart" class="chart-host" aria-label="Project income and expenditure chart"></div></section><section class="panel"><div class="panel-heading"><div><h2>Expense distribution</h2><p class="mute">By recorded category</p></div></div><div id="rk-report-expense" class="chart-host" aria-label="Expense category chart"></div></section></div><h2>Project performance</h2>${projects.length ? projects.map((p) => `<div class="card"><div class="row"><b>${esc(p.name)}</b><b>${money(p.balance)}</b></div><div class="row mute"><span class="in">${money(p.in)} in</span><span class="out">${money(p.out)} out</span></div><div class="bar-track"><div class="bar-fill" style="width:${Math.max(0, Math.min(100, (p.out / Math.max(1, ...projects.map((x) => x.out))) * 100))}%"></div></div></div>`).join("") : '<div class="empty">No approved transactions in this period.</div>'}
  <h2>Expense categories</h2>${
    Object.keys(cats).length
      ? Object.entries(cats)
          .sort((a, b) => b[1] - a[1])
          .map(
            ([k, v]) =>
              `<div class="card"><div class="row"><b>${esc(k)}</b><b>${money(v)}</b></div><div class="bar-track"><div class="bar-fill" style="width:${(v / max) * 100}%"></div></div></div>`,
          )
          .join("")
      : '<div class="empty">No expense categories yet.</div>'
  }
  <div class="acts"><button class="btn ghost" style="flex:1" onclick="downloadReport()">Export Excel / CSV</button><button class="btn" style="flex:1" onclick="printProgressReport()">Print / Save PDF</button></div>`;
}
function printProgressReport() {
  const rows = reportRows(),
    inc = sumT(rows, "in"),
    out = sumT(rows, "out");
  const projects = acctsM().map((a) => {
    const tx = rows.filter((t) => t.acc === a.id),
      bills = S.bills.filter((b) => b.proj === a.id);
    const paid = S.tx
      .filter(
        (t) =>
          t.acc === a.id &&
          t.party &&
          t.type === "out" &&
          t.status !== "pending",
      )
      .reduce((n, t) => n + t.amt, 0);
    return {
      name: a.name,
      inc: sumT(tx, "in"),
      out: sumT(tx, "out"),
      balance: sumT(tx, "in") - sumT(tx, "out"),
      due: Math.max(0, bills.reduce((n, b) => n + b.amt, 0) - paid),
      count: tx.length,
    };
  });
  const vendors = S.parties
    .map((p) => ({
      name: p.name,
      type: p.type,
      billed: ptBill(p.id),
      paid: ptPaid(p.id),
      due: ptBill(p.id) - ptPaid(p.id),
    }))
    .filter((p) => p.billed || p.paid);
  const mats = S.mats
    .map((m) => {
      const k = matStock(m.id);
      return {
        name: m.name,
        unit: m.unit,
        received: k.r,
        used: k.u,
        stock: k.r - k.u,
      };
    })
    .filter((m) => m.received || m.used);
  const present = Object.values(S.att).reduce(
    (n, d) =>
      n + Object.values(d || {}).filter((v) => v === "P" || v === "OT").length,
    0,
  );
  const escH = (x) =>
    String(x ?? "").replace(
      /[&<>"]/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
    );
  const table = (heads, body) =>
    `<table><thead><tr>${heads.map((x) => `<th>${x}</th>`).join("")}</tr></thead><tbody>${body || `<tr><td colspan="${heads.length}">No records</td></tr>`}</tbody></table>`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Project Progress Report</title><style>
  *{box-sizing:border-box}body{font:14px Arial,sans-serif;color:#17232d;margin:24px}h1{margin:0;color:#176b52}h2{font-size:17px;margin:24px 0 8px;border-bottom:2px solid #dce8e2;padding-bottom:6px}.sub{color:#667784;margin:6px 0 18px}.kpis{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:14px 0}.k{border:1px solid #dce4ea;border-radius:8px;padding:10px}.k span{display:block;color:#667784;font-size:12px}.k b{font-size:17px}table{width:100%;border-collapse:collapse;margin:8px 0 18px}th,td{border:1px solid #dce4ea;padding:8px;text-align:left}th{background:#e8f2ee}td.num{text-align:right;white-space:nowrap}.foot{margin-top:25px;color:#667784;font-size:11px}@media print{body{margin:12mm}button{display:none}}
  </style></head><body onload="setTimeout(()=>window.print(),350)"><h1>${escH(S.bizName)}</h1><div class="sub">Project Progress & Financial Report · Generated ${new Date().toLocaleString("en-IN")} · Period: ${escH(reportRange)}</div>
  <div class="kpis"><div class="k"><span>Total Cash In</span><b>${money(inc)}</b></div><div class="k"><span>Total Cash Out</span><b>${money(out)}</b></div><div class="k"><span>Net Cash Flow</span><b>${money(inc - out)}</b></div></div>
  <h2>Project-wise financial summary</h2>${table(["Project", "Cash In", "Cash Out", "Balance", "Entries"], projects.map((p) => `<tr><td>${escH(p.name)}</td><td class="num">${money(p.inc)}</td><td class="num">${money(p.out)}</td><td class="num">${money(p.balance)}</td><td>${p.count}</td></tr>`).join(""))}
  <h2>Vendor balances</h2>${table(["Vendor", "Type", "Billed", "Paid", "Outstanding"], vendors.map((v) => `<tr><td>${escH(v.name)}</td><td>${escH(v.type)}</td><td class="num">${money(v.billed)}</td><td class="num">${money(v.paid)}</td><td class="num">${money(v.due)}</td></tr>`).join(""))}
  <h2>Material stock snapshot</h2>${table(["Material", "Received", "Used", "Available"], mats.map((m) => `<tr><td>${escH(m.name)}</td><td>${nf(m.received)} ${escH(m.unit)}</td><td>${nf(m.used)} ${escH(m.unit)}</td><td>${nf(m.stock)} ${escH(m.unit)}</td></tr>`).join(""))}
  <h2>Labour attendance snapshot</h2><p>Present / overtime marks recorded: <b>${present}</b>. This is a count of attendance marks across saved dates, not a unique worker count.</p>
  <div class="foot">This report is generated from records currently saved in this app. Vendor outstanding is calculated from bills less payments and should be reconciled with supplier statements.</div></body></html>`;
  const w = window.open("", "_blank");
  if (!w) {
    toast("Allow pop-ups to print or save the PDF.");
    return;
  }
  w.document.open();
  w.document.write(html);
  w.document.close();
}
function downloadReport() {
  const l = reportRows(),
    rows = [
      [
        "Project",
        "Date",
        "Time",
        "Type",
        "Amount",
        "Category",
        "Note",
        "Party",
        "Payment mode",
        "Added by",
      ],
      ...l.map((t) => [
        (S.accounts.find((a) => a.id === t.acc) || {}).name || "",
        t.date,
        t.time || "",
        t.type === "in" ? "In" : "Out",
        t.amt,
        t.cat || "",
        t.note || "",
        (S.parties.find((p) => p.id === t.party) || {}).name || "",
        t.mode || "",
        t.by || "",
      ]),
    ];
  downloadCSV("cash-book-report.csv", rows);
}

function toolsView() {
  const tile = (ic, l, t) =>
    `<button class="tile" onclick="go('${t}')"><span class="ti">${appIcon(ic)}</span><span>${l}</span></button>`;
  return `<div class="grid">${tile("calculator", "Calculator", "calc")}${tile("measure", "Measurements", "meas")}</div>`;
}
let CE = ""; // what is typed in the calculator
function calcView() {
  CE = "";
  return `<div class="card"><div class="mute" id="cexp">&nbsp;</div><div class="big" id="cd" style="text-align:right">0</div></div><div class="kp">${["C", "⌫", "%", "÷", "7", "8", "9", "×", "4", "5", "6", "−", "1", "2", "3", "+", "0", ".", "(", ")"].map((k) => `<button class="key ${"÷×−+".includes(k) ? "op" : ""}" onclick="calcKey('${k}')">${k}</button>`).join("")}<button class="key eq" style="grid-column:span 4" onclick="calcKey('=')">=</button></div>`;
}
function calcKey(k) {
  if (k === "C") {
    CE = "";
    $("cexp").innerHTML = "&nbsp;";
  } else if (k === "⌫") CE = CE.slice(0, -1);
  else if (k === "=") {
    const v = ev(
      CE.replace(/×/g, "*")
        .replace(/÷/g, "/")
        .replace(/−/g, "-")
        .replace(/%/g, "/100"),
    );
    if (!isNaN(v)) {
      $("cexp").textContent = CE + " =";
      CE = String(+v.toFixed(8));
    }
  } else CE += k;
  $("cd").textContent = CE || "0";
}
const UN = {
  Length: {
    mm: 0.001,
    cm: 0.01,
    m: 1,
    km: 1000,
    inch: 0.0254,
    ft: 0.3048,
    yard: 0.9144,
    mile: 1609.344,
  },
  Weight: {
    g: 0.001,
    kg: 1,
    quintal: 100,
    tonne: 1000,
    lb: 0.45359237,
    oz: 0.028349523,
  },
  Area: {
    "sq ft": 0.09290304,
    "sq yd": 0.83612736,
    "sq m": 1,
    acre: 4046.8564224,
    hectare: 10000,
  },
  Volume: {
    ml: 0.001,
    litre: 1,
    "m³": 1000,
    "cu ft": 28.316846592,
    "gallon (US)": 3.785411784,
  },
  Temperature: { "°C": 1, "°F": 1, K: 1 },
};
function measView() {
  return `<div class="card"><label>Type</label><select id="mc" onchange="measInit()">${Object.keys(
    UN,
  )
    .map((k) => `<option>${k}</option>`)
    .join(
      "",
    )}</select><label>Value</label><input id="mv" inputmode="decimal" value="1" oninput="measCalc()"><label>From</label><select id="mf" onchange="measCalc()"></select><label>To</label><select id="mt" onchange="measCalc()"></select><div class="big" id="mr" style="margin-top:12px"></div></div>`;
}
function measInit() {
  const u = Object.keys(UN[$("mc").value]),
    o = u.map((x) => `<option>${x}</option>`).join("");
  $("mf").innerHTML = o;
  $("mt").innerHTML = o;
  $("mt").selectedIndex = Math.min(1, u.length - 1);
  measCalc();
}
function measCalc() {
  const c = $("mc").value,
    f = $("mf").value,
    t = $("mt").value,
    v = ev($("mv").value);
  let r;
  if (isNaN(v)) {
    $("mr").textContent = "Enter a number";
    return;
  }
  if (c === "Temperature") {
    const C = f === "°C" ? v : f === "°F" ? ((v - 32) * 5) / 9 : v - 273.15;
    r = t === "°C" ? C : t === "°F" ? (C * 9) / 5 + 32 : C + 273.15;
  } else r = (v * UN[c][f]) / UN[c][t];
  $("mr").textContent =
    r.toLocaleString(undefined, { maximumFractionDigits: 6 }) + " " + t;
}

function settingsSheet() {
  openSheet(
    `<h2 style="margin-top:0">Settings</h2><div class="card"><b>${esc(S.name)}</b><div class="mute">${firmsOnly() ? "Runs the app for all firms" : `${roleLabel()} · ${esc(S.bizName)}`}</div></div><label>Theme</label><div class="seg" style="display:flex"><button style="flex:1" class="${S.theme !== "dark" ? "on" : ""}" onclick="setTheme('light')">Day</button><button style="flex:1" class="${S.theme === "dark" ? "on" : ""}" onclick="setTheme('dark')">Night</button></div><div class="acts">${firmsOnly() ? "" : `<button class="btn ghost" onclick="nameSheet()">Change your name</button>`}<button class="btn ghost" onclick="passwordSheet()">Change password</button></div>${isOwner() ? `<div class="acts"><button class="btn ghost" onclick="firmSheet()">Change firm name</button></div>` : ""}<div class="acts"><button class="btn bad" onclick="logOut()">Log out</button><button class="btn" onclick="closeSheet()">Done</button></div>`,
    null,
  );
}
function setTheme(t) {
  S.theme = t;
  localStorage.setItem("cashbook-theme", t);
  render();
  settingsSheet();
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
const pendT = () => S.tx.filter((t) => t.status === "pending");
const kindOpts = () =>
  '<option value="site">Project / site</option><option value="person">Other</option>';
const DC = () => [
  "Contractor’s payment",
  "Suppliers payment",
  "Petty cash",
  "Labour wages",
  "Material",
  "Client payment",
];
const MODES = ["Cash", "Cheque", "UPI", "Bank"];
let LD = today();
const LW = { P: 1, H: 0.5, OT: 1.5, A: 0 };
const wage = (l, c) => (c ? l.rate * LW[c] : 0);
const ptPaid = (id) =>
  S.tx
    .filter(
      (t) =>
        t.party === id &&
        t.type === "out" &&
        t.status !== "pending" &&
        canAccessProject(t.acc),
    )
    .reduce((s, t) => s + t.amt, 0);
const ptBill = (id) =>
  S.bills
    .filter((b) => b.party === id && (!b.proj || canAccessProject(b.proj)))
    .reduce((s, b) => s + b.amt, 0);
function setPayMode(mode) {
  const online = mode !== "Cash";
  const cashBtn = $("paycash"),
    onlineBtn = $("payonline"),
    wrap = $("onlineMethods");
  if (cashBtn) cashBtn.className = "" + (!online ? "active cash-active" : "");
  if (onlineBtn)
    onlineBtn.className = "" + (online ? "active online-active" : "");
  if (wrap) wrap.style.display = online ? "" : "none";
  const field = $("f8");
  if (field) {
    if (!online) field.value = "Cash";
    else if (mode !== "Online" && MODES.includes(mode)) field.value = mode;
    else if (!["UPI", "Bank", "Cheque"].includes(field.value))
      field.value = "UPI";
  }
}
function bizFields(t) {
  const par = `<label>Paid to / received from</label><select id="f9"><option value="">Nobody</option>${S.parties.map((p) => `<option value="${p.id}" ${t && t.party === p.id ? "selected" : ""}>${esc(p.name)} (${p.type})</option>`).join("")}</select>`;
  const current = t && MODES.includes(t.mode) ? t.mode : "Cash";
  const online = current !== "Cash";
  return (
    par +
    `<label>Payment type</label><div class="pay-type-switch"><button type="button" id="paycash" class="${online ? "" : "active cash-active"}" onclick="setPayMode('Cash')"><span class="pay-ico">₹</span> Cash</button><button type="button" id="payonline" class="${online ? "active online-active" : ""}" onclick="setPayMode('Online')"><span class="pay-ico">↗</span> Online</button></div><div id="onlineMethods" style="${online ? "" : "display:none"}"><label>Online payment method</label><select id="f8">${MODES.filter(
      (m) => m !== "Cash",
    )
      .map(
        (m) => `<option ${t && t.mode === m ? "selected" : ""}>${m}</option>`,
      )
      .join("")}</select></div><input type="hidden" id="f8cash" value="Cash">`
  );
}
function routeSnapshot() {
  return {
    cashBookRoute: true,
    tab: V.tab,
    acc: V.acc || null,
    party: V.party || null,
    mat: V.mat || null,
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
  } else {
    V.tab = "home";
    V.acc = null;
    V.party = null;
    V.mat = null;
  }
  render();
  window.scrollTo(0, 0);
}
function go(t) {
  V.tab = t;
  V.acc = null;
  V.party = null;
  V.mat = null;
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
    if (k === "amount_paise") return money(v / 100);
    const known = [S.accounts, S.team, S.parties, S.sources].flat();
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
        : T[t];
  const detailed = (t === "acc" && V.acc) || (t === "party" && V.party) || (t === "mat" && V.mat);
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
    </main>${mobileNav(t)}`;
  if (t === "meas") measInit();
  window.RKUI?.enhanceView();
}

function rkIcon(name) {
  return `<span class="rk-icon" data-rk-icon="${name}" aria-hidden="true"></span>`;
}
function initials(name) { return String(name || "RK").trim().split(/\s+/).slice(0,2).map(x => x[0] || "").join("").toUpperCase(); }
function visiblePending() {
  const ids = new Set(acctsM().map(a => a.id));
  return S.tx.filter(t => ids.has(t.acc) && t.status === "pending").length +
    S.reqs.filter(r => S.tx.some(t => t.id === r.tx && ids.has(t.acc))).length;
}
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
function navigateProject(id) {
  if (!canAccessProject(id)) return toast("You are not assigned to this project.");
  V.tab = "acc"; V.acc = id; V.party = null; V.mat = null;
  pushRoute(); render(); window.scrollTo(0,0);
}
function chooseEntryProject() {
  const projects = acctsM();
  if (!projects.length) return toast("Create or get access to a project first.");
  if (projects.length === 1) { navigateProject(projects[0].id); return editTx(); }
  formSheet("New cash entry", `<label for="entryProject">Select project</label><select id="entryProject">${projects.map(a=>`<option value="${esc(a.id)}">${esc(a.name)}</option>`).join("")}</select>`, "Continue", () => { const id = $("entryProject").value; closeSheet(); navigateProject(id); editTx(); });
}
function metricCard(label,value,icon,tone="",note="") {
  return `<div class="metric-card ${tone}"><div class="metric-top"><span>${label}</span><span class="metric-icon">${rkIcon(icon)}</span></div><strong>${value}</strong>${note ? `<small>${note}</small>` : ""}</div>`;
}

function projectDashboardView() {
  const projects = acctsM().map((a) => {
    const tx = S.tx.filter((t) => t.acc === a.id && t.status !== "pending");
    const inc = sumT(tx, "in"),
      out = sumT(tx, "out");
    const bills = S.bills.filter((b) => b.proj === a.id);
    const paid = S.tx
      .filter(
        (t) =>
          t.acc === a.id &&
          t.party &&
          t.type === "out" &&
          t.status !== "pending",
      )
      .reduce((n, t) => n + t.amt, 0);
    const outstanding = Math.max(
      0,
      bills.reduce((n, b) => n + b.amt, 0) - paid,
    );
    return {
      id: a.id,
      name: a.name,
      inc,
      out,
      balance: inc - out,
      outstanding,
      count: tx.length,
    };
  });
  const totals = projects.reduce(
    (z, p) => ({
      inc: z.inc + p.inc,
      out: z.out + p.out,
      balance: z.balance + p.balance,
      outstanding: z.outstanding + p.outstanding,
    }),
    { inc: 0, out: 0, balance: 0, outstanding: 0 },
  );
  return `<div class="report-grid"><div class="kpi"><span>Projects</span><b>${projects.length}</b></div><div class="kpi"><span>Total Cash In</span><b class="in">${money(totals.inc)}</b></div><div class="kpi"><span>Total Cash Out</span><b class="out">${money(totals.out)}</b></div><div class="kpi"><span>Vendor outstanding*</span><b>${money(totals.outstanding)}</b></div></div>
  <div class="card sum"><div class="mute">Net project cash balance</div><div class="big">${money(totals.balance)}</div><div class="mute">Approved transactions only</div></div>
  <div class="section-toolbar"><div><h2>Project-wise summary</h2><p class="mute">Approved cash flow and estimated vendor balances</p></div><button class="btn ghost" onclick="go('reports')">Open reports</button></div>
  <div class="project-summary-grid">${projects.length ? projects.map((p) => `<div class="card"><div class="row"><b>${esc(p.name)}</b><b>${money(p.balance)}</b></div><div class="row mute"><span class="in">${money(p.inc)} In</span><span class="out">${money(p.out)} Out</span></div><div class="row mute"><span>${p.count} approved entries</span><span>Vendor due ${money(p.outstanding)}</span></div><div class="acts"><button class="btn ghost" onclick="navigateProject('${p.id}')">Open project</button></div></div>`).join("") : '<div class="empty">No projects available yet.</div>'}</div>
  <div class="mute" style="margin:10px 2px">*Vendor outstanding is calculated from recorded vendor bills less recorded payments. It is a simple ledger estimate, not a verified supplier statement.</div>`;
}
function appIcon(key) {
  const paths = {
    business:
      '<path d="M3 21h18M5 21V8l7-5 7 5v13M9 21v-7h6v7M8 10h.01M16 10h.01"/>',
    personal:
      '<circle cx="12" cy="8" r="3.5"/><path d="M5 21c.5-4 3-6 7-6s6.5 2 7 6"/>',
    tools:
      '<path d="M14 6l4 4M5 19l7-7M14 4a4 4 0 0 0 5 5l-8 8-4-4 8-8a4 4 0 0 0-1-1z"/><path d="M4 20l2-2"/>',
    data: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 16v-4m4 4V8m4 8v-6"/>',
    settings:
      '<circle cx="12" cy="12" r="3"/><path d="M19 13.5l2 1.2-2 3.4-2.2-1a8 8 0 0 1-2 .9l-.4 2.4h-4.8l-.4-2.4a8 8 0 0 1-2-.9l-2.2 1-2-3.4 2-1.2a8 8 0 0 1 0-2.3l-2-1.2 2-3.4 2.2 1a8 8 0 0 1 2-.9l.4-2.4h4.8l.4 2.4a8 8 0 0 1 2 .9l2.2-1 2 3.4-2 1.2a8 8 0 0 1 0 2.3z"/>',
    projects: '<path d="M3 20h18M5 20V9l7-5 7 5v11M9 20v-6h6v6"/>',
    payments:
      '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M7 15h4"/>',
    reports: '<path d="M4 20V10m5 10V4m5 16v-7m5 7V7"/>',
    vendors:
      '<circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.5"/><path d="M3 20c.3-4 2.2-6 6-6s5.7 2 6 6m1-5c3 0 4.7 1.5 5 4"/>',
    labour:
      '<circle cx="12" cy="7" r="3"/><path d="M5 20c.4-4.5 2.7-7 7-7s6.6 2.5 7 7M4 5l2-2m12 0 2 2"/>',
    approvals: '<path d="M5 3h11l3 3v15H5zM8 11l2 2 4-4M8 17h8"/>',
    sources:
      '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M7 15h4"/>',
    materials: '<path d="M3 8l9-5 9 5-9 5-9-5zM3 8v9l9 4 9-4V8M12 13v8"/>',
    team: '<circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.5"/><path d="M3 20c.4-4 2.3-6 6-6s5.6 2 6 6m1-5c3 0 4.7 1.5 5 4"/>',
    accounts:
      '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 9h8M8 13h8M8 17h4"/>',
    split: '<path d="M7 7h10l-3-3m3 3-3 3M17 17H7l3-3m-3 3 3 3"/>',
    history:
      '<path d="M4 12a8 8 0 1 0 2-5.3L4 9"/><path d="M4 4v5h5m3-1v4l3 2"/>',
    calculator:
      '<rect x="5" y="3" width="14" height="18" rx="2"/><rect x="8" y="6" width="8" height="3" rx="1"/><path d="M8 13h.01M12 13h.01M16 13h.01M8 17h.01M12 17h.01M16 17h.01"/>',
    measure: '<path d="M3 7h18v10H3z"/><path d="M7 7v4m4-4v2m4-2v4m4-4v2"/>',
  };
  const map = {
    calculator: "calculator",
    measure: "measure",
    "🏗": "business",
    "👤": "personal",
    "🧮": "tools",
    "📊": "data",
    "⚙️": "settings",
    "🏢": "projects",
    "🧾": "payments",
    "📈": "reports",
    "🤝": "vendors",
    "👷": "labour",
    "✅": "approvals",
    "💼": "sources",
    "📦": "materials",
    "👥": "team",
    "👛": "accounts",
    "➗": "split",
  };
  const k = map[key] || "reports";
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${paths[k] || paths.reports}</svg>`;
}
function homeView() {
  const projects = acctsM();
  const ids = new Set(projects.map(a=>a.id));
  const all = S.tx.filter(t=>ids.has(t.acc));
  const rows = all.filter(t=>t.status !== "pending");
  const i = sumT(rows,"in"), o = sumT(rows,"out");
  const recent = [...all].sort((a,b)=>(dateKey(b.date)+(b.time||"")).localeCompare(dateKey(a.date)+(a.time||""))).slice(0,6);
  const pending = visiblePending();
  const projectList = projects.map(a=> {
    const l = rows.filter(t=>t.acc===a.id), inc=sumT(l,"in"), out=sumT(l,"out");
    return {a,inc,out,count:l.length};
  }).sort((a,b)=>b.out-a.out);
  const date = new Date().toLocaleDateString("en-IN",{day:"numeric",month:"long",year:"numeric"});
  return `<div class="dashboard-intro"><div><h2>Financial overview</h2><p class="mute">${esc(date)} · Approved entries across your projects</p></div><div class="intro-actions"><button class="btn ghost" onclick="dataSheet()">${rkIcon("Download")} Export</button><button class="btn" onclick="chooseEntryProject()">${rkIcon("Plus")} New entry</button></div></div>
    <div class="metrics-grid">${metricCard("Net cash balance",money(i-o),"Wallet","balance","All-time approved balance")}${metricCard("Cash in",money(i),"ArrowDownLeft","positive","Approved receipts")}${metricCard("Cash out",money(o),"ArrowUpRight","negative","Approved payments")}${metricCard("Pending approvals",String(pending),"ClipboardCheck","attention",pending ? "Awaiting review" : "No pending items")}</div>
    <div class="analytics-grid">
      <section class="panel"><div class="panel-heading"><div><h2>Cash flow</h2><p class="mute">Approved entries · Last 6 months</p></div><div class="chart-legend"><span><i class="legend-in"></i> Cash in</span><span><i class="legend-out"></i> Cash out</span></div></div><div class="chart-host" id="rk-cash-chart" aria-label="Monthly cash in and cash out chart"></div></section>
      <section class="panel"><div class="panel-heading"><div><h2>Expense breakdown</h2><p class="mute">All-time approved expenses</p></div></div><div class="chart-host" id="rk-expense-chart" aria-label="Expense breakdown by category"></div></section>
    </div>
    <div class="dashboard-lower"><section class="panel"><div class="panel-heading"><div><h2>Recent payments</h2><p class="mute">Latest accessible entries</p></div><button class="link" onclick="go('hist')">View all ${rkIcon("ArrowRight")}</button></div>
    <div class="recent-list">${recent.length ? recent.map(t=>`<button class="recent-row" onclick="navigateProject('${t.acc}')"><span class="recent-icon ${t.type==='in'?'positive':'negative'}">${rkIcon(t.type==="in"?"ArrowDownLeft":"ArrowUpRight")}</span><span class="recent-description"><b>${esc(t.note || t.cat || (t.type === "in" ? "Cash in":"Cash out"))}</b><small>${esc(projects.find(a=>a.id===t.acc)?.name || "")} · ${esc(dateKey(t.date)?fmtD(dateKey(t.date)):"Undated")}${t.status==="pending"?" · Pending":""}</small></span><strong class="${t.type}">${t.type==="in"?"+":"−"}${money(t.amt)}</strong></button>`).join("") : '<div class="empty">No payments recorded yet.</div>'}</div></section>
    <section class="panel"><div class="panel-heading"><div><h2>Projects</h2><p class="mute">${projects.length} accessible projects</p></div><button class="link" onclick="go('acc')">View all ${rkIcon("ArrowRight")}</button></div>
    <div class="project-preview">${projectList.length ? projectList.slice(0,5).map(({a,inc,out,count})=>`<button class="project-preview-row" onclick="navigateProject('${a.id}')"><div class="row"><span class="project-name">${rkIcon("Building2")}<b>${esc(a.name)}</b></span><strong>${money(inc-out)}</strong></div><div class="row mute"><span>${count} approved entries</span><span>${money(out)} spent</span></div><div class="cash-mix" title="Cash in and cash out proportions"><i style="width:${inc+out?inc/(inc+out)*100:0}%"></i><i style="width:${inc+out?out/(inc+out)*100:0}%"></i></div></button>`).join("") : '<div class="empty">No projects available.</div>'}</div></section></div>
    <section class="panel quick-panel"><div class="panel-heading"><h2>Site operations</h2></div><div class="quick-grid">${[["party","Vendors","Handshake"],["lab","Labour attendance","HardHat"],["mat","Material stock","Package"],["req","Approvals","ClipboardCheck"],["reports","Financial reports","ChartNoAxesCombined"]].map(([id,label,icon])=>`<button onclick="go('${id}')">${rkIcon(icon)}<span>${label}</span>${rkIcon("ChevronRight")}</button>`).join("")}</div></section>`;
}
function accList() {
  const L = acctsM();
  return `<div class="section-toolbar"><div><h2>All projects</h2><p class="mute">${L.length} accessible projects</p></div>${canManage()?'<button class="btn" onclick="addAcc()">+ New project</button>':""}</div><div class="project-grid">${L.length ? L.map(a => {
    const l=S.tx.filter(t=>t.acc===a.id && t.status!=="pending"), i=sumT(l,"in"),o=sumT(l,"out");
    return `<button class="project-card" onclick="openAcc('${a.id}')"><div class="row"><span class="project-mark">${rkIcon("Building2")}</span><span class="tag">${esc(kindLabel[a.kind]||"Project")}</span></div><h3>${esc(a.name)}</h3><div class="mute">Net approved balance</div><div class="project-balance">${money(i-o)}</div><div class="project-stats"><div><small>Cash in</small><b class="in">${money(i)}</b></div><div><small>Cash out</small><b class="out">${money(o)}</b></div></div><div class="project-card-foot"><span>${l.length} approved entries</span><span>Open project ${rkIcon("ArrowRight")}</span></div></button>`;
  }).join("") : `<div class="empty">${canManage()?"No projects yet.":"You aren't assigned to a project yet. Ask the admin to add you."}</div>`}</div>`;
}

function txRow(t, sa) {
  const p = S.reqs.find((r) => r.tx === t.id),
    a = S.accounts.find((x) => x.id === t.acc) || {},
    pt = S.parties.find((x) => x.id === t.party),
    pd = t.status === "pending",
    lock = p || (pd && !isAdmin());
  const timeText = t.time
    ? new Date(`2000-01-01T${t.time}`).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : "Time not recorded";
  const title = t.type === "out" && pt ? "Paid to " + pt.name : (t.note || (t.type === "in" ? "Money in" : "Money out"));
  const details = [
    sa ? a.name : "",
    t.cat || "",
    t.mode || "",
    t.type === "out" && pt && t.note ? t.note : "",
    srcName(t.src) || "",
    t.by ? "by " + t.by : "",
  ].filter(Boolean).map(esc);
  const status = pd ? '<span class="tag p">Pending approval</span>' : p ? `<span class="tag p">${p.action === "delete" ? "Delete" : "Edit"} waiting for approval</span>` : "";
  const links = `${t.photo ? `<button class="link" onclick="viewBill('${t.id}')">Bill</button>` : ""}${lock ? "" : `<button class="link" onclick="editTx('${t.id}')">Edit</button><button class="link" onclick="copyTx('${t.id}')">Copy</button><button class="link" style="color:var(--bad)" onclick="delTx('${t.id}')">Delete</button>`}`;
  return `<div class="tx compact-tx" style="border-left-color:var(--${t.type === "in" ? "acc" : "bad"})">
    <div class="tx-main">
      <div class="tx-content"><b class="tx-title">${esc(title)}</b><div class="tx-meta"><span class="tx-time">${esc(timeText)}</span>${details.length ? `<span>${details.join(" · ")}</span>` : ""}</div>${status ? `<div class="tx-state">${status}</div>` : ""}</div>
      <div class="tx-end"><b class="${t.type} tx-amount">${t.type === "in" ? "+" : "−"}${money(t.amt)}</b>${links ? `<details class="tx-menu"><summary aria-label="Actions for ${esc(title)}" title="Transaction actions">⋯</summary><span class="tx-action-links" onclick="this.closest('details').open=false">${links}</span></details>` : ""}</div>
    </div>${isAdmin() ? decisionButtons(t, p) : ""}</div>`;
}
// Keep only the selected transaction menu open, and support dismissal.
document.addEventListener("click", (e) => {
  document.querySelectorAll(".tx-menu[open]").forEach((menu) => {
    if (!menu.contains(e.target)) menu.open = false;
  });
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    document.querySelectorAll(".tx-menu[open]").forEach((menu) => {
      menu.open = false;
      menu.querySelector("summary")?.focus();
    });
  }
});
// Approve and reject buttons for an entry that is waiting, or has a change waiting.
function decisionButtons(t, request) {
  if (t.status === "pending")
    return `<div class="acts"><button class="btn ghost sm" onclick="decide('${t.id}',false)">Reject</button><button class="btn sm" onclick="decide('${t.id}',true)">Approve</button></div>`;
  if (!request) return "";
  return `<div class="mute">Asked by ${esc(request.who)}</div>${request.action === "edit" ? changeLines(t, request.data) : ""}<div class="acts"><button class="btn ghost sm" onclick="resolve('${request.id}',false)">Decline ${request.action}</button><button class="btn sm" onclick="resolve('${request.id}',true)">Approve ${request.action}</button></div>`;
}
function copyTx(id) {
  const t = S.tx.find((x) => x.id === id);
  if (!t || !canAccessProject(t.acc))
    return toast("You are not assigned to this project.");
  const newId = Storage.newId();
  const options = acctsM()
    .map(
      (a) =>
        `<option value="${a.id}" ${a.id === t.acc ? "selected" : ""}>${esc(a.name)}${a.id === t.acc ? " (same project)" : ""}</option>`,
    )
    .join("");
  openSheet(
    `<h2 style="margin-top:0">Copy transaction</h2>
    <div class="mute">A new transaction will be created. The original transaction will remain unchanged.</div>
    <div class="card"><b>${esc(t.note || (t.type === "in" ? "Money in" : "Money out"))}</b><div class="mute">${money(t.amt)} · ${fmtD(t.date)} · ${t.type === "in" ? "Cash In" : "Cash Out"}</div></div>
    <label>Copy to project</label><select id="copyProject">${options}</select>
    <div class="mute">Date, amount, category, notes, payment details and the bill photo will be copied. You can edit the new entry afterwards.</div>
    <div class="acts"><button class="btn ghost" onclick="closeSheet()">Cancel</button><button class="btn" onclick="S._cb()">Copy transaction</button></div>`,
    async () => {
      const acc = $("copyProject").value;
      const saved = await onServer(async () => {
        const photo = t.photo ? await Storage.photoData(t.id) : "";
        await Storage.addTransaction(newId, { ...t, acc, photo }, isAdmin());
      });
      if (!saved) return;
      closeSheet();
      toast(isAdmin() ? "Transaction copied." : "Copy sent for approval.");
    },
  );
}
function reqView() {
  const line = (t) => {
    const a = S.accounts.find((x) => x.id === t.acc) || {},
      pr = S.parties.find((x) => x.id === t.party);
    return `<div class="row"><b>${t.type === "in" ? "Cash In" : "Cash Out"}</b><b class="${t.type}">${money(t.amt)}</b></div><div class="mute">${esc(a.name)}${pr ? " · " + esc(pr.name) : ""}${t.note ? " · " + esc(t.note) : ""} · by ${esc(t.by)} · ${fmtD(t.date)}</div>`;
  };
  const pt = pendT().filter(t => canAccessProject(t.acc));
  const waiting = pt
    .map(
      (t) =>
        `<div class="card">${line(t)}${t.photo ? `<button class="link" onclick="viewBill('${t.id}')">View bill</button>` : ""}${isAdmin() ? `<div class="acts"><button class="btn ghost sm" onclick="decide('${t.id}',false)">Reject</button><button class="btn sm" onclick="decide('${t.id}',true)">Approve</button></div>` : ""}</div>`,
    )
    .join("");
  const rejected = S.rejected
    .filter(t => canAccessProject(t.acc))
    .slice()
    .sort((a, b) => b.decidedAt.localeCompare(a.decidedAt))
    .slice(0, 20)
    .map(
      (t) =>
        `<div class="card">${line(t)}<div class="mute">Rejected by ${esc(t.decidedBy)}</div></div>`,
    )
    .join("");
  return (
    waiting +
    (S.reqs.length || !pt.length ? reqView0() : "") +
    (rejected ? `<h2>Recently rejected</h2>${rejected}` : "")
  );
}
async function decide(id, ok) {
  if (!isAdmin()) return;
  if (await onServer(() => Storage.decideTransaction(id, ok)))
    toast(
      ok ? "Entry approved." : "Entry rejected. It's listed under Approvals.",
    );
}
// People who only see the projects they're assigned to. Admins and Accountants see all.
const assignableMembers = () =>
  S.team.filter((m) => m.active && ["manager", "staff"].includes(m.role));
const memberCheckbox = (m, cls, checked) =>
  `<label class="row" style="justify-content:flex-start;color:var(--ink)"><input type="checkbox" class="${cls}" value="${m.id}" ${checked ? "checked" : ""} style="width:auto">${esc(m.name)} <span class="mute">· ${RL[m.role]}</span></label>`;
const checkedValues = (cls) =>
  [...document.querySelectorAll(`.${cls}:checked`)].map((x) => x.value);
function partyView() {
  const p = V.party && S.parties.find((x) => x.id === V.party);
  if (!p) {
    V.party = null;
    return (
      (S.parties.length
        ? S.parties
            .map(
              (x) =>
                `<div class="card" onclick="V.party='${x.id}';pushRoute();render();window.scrollTo(0,0)" style="cursor:pointer"><div class="row"><div><b>${esc(x.name)}</b><div class="mute">${x.type}</div></div><div><b class="out">${money(ptBill(x.id) - ptPaid(x.id))}</b><div class="mute" style="text-align:right">To pay</div></div></div></div>`,
            )
            .join("")
        : '<div class="empty">Add contractors and suppliers to track what you owe them.</div>') +
      (canManage()
        ? `<button class="btn fab" onclick="addParty()">+ New vendor</button>`
        : "")
    );
  }
  const b = ptBill(p.id),
    d = ptPaid(p.id);
  const rows = [
    ...S.bills
      .filter((x) => x.party === p.id && (!x.proj || canAccessProject(x.proj)))
      .map((x) => ({
        id: x.id,
        d: x.date,
        l: "Bill" + (x.note ? " · " + x.note : ""),
        a: x.amt,
        c: "out",
      })),
    ...S.tx
      .filter(
        (t) => t.party === p.id && t.type === "out" && canAccessProject(t.acc),
      )
      .map((t) => ({
        d: t.date,
        l:
          "Paid" +
          (t.mode ? " · " + t.mode : "") +
          (t.note ? " · " + t.note : "") +
          (t.status === "pending" ? " (pending)" : ""),
        a: t.amt,
        c: "in",
      })),
  ].sort((x, y) => y.d.localeCompare(x.d));
  return `<div class="card sum"><div class="mute">${p.type} · To pay</div><div class="big">${money(b - d)}</div><div class="three"><div><b>${money(b)}</b><div class="mute">Billed</div></div><div><b class="in">${money(d)}</b><div class="mute">Paid</div></div></div></div><div class="acts">${canManage() ? `<button class="btn ghost" onclick="addBill('${p.id}')">+ Bill</button>` : ""}<button class="btn" onclick="payParty('${p.id}')">Pay</button></div><div class="card">${rows.length ? rows.map((r) => `<div class="tx"><div class="row"><div><b>${esc(r.l)}</b><div class="mute">${fmtD(r.d)}</div></div><b class="${r.c}">${money(r.a)}</b></div>${r.id && isOwner() ? `<div style="text-align:right"><button class="link" style="color:var(--bad)" onclick="delBill('${r.id}')">Delete</button></div>` : ""}</div>`).join("") : '<div class="empty">No bills or payments yet.</div>'}</div>${isOwner() ? `<div style="text-align:center"><button class="link" style="color:var(--bad)" onclick="delParty('${p.id}')">Remove vendor</button></div>` : ""}`;
}
function addParty() {
  if (!canManage()) return toast("Only managers and above can add this.");
  const id = Storage.newId();
  formSheet(
    "New vendor",
    `<label>Name</label><input id="f1" placeholder="e.g. Mohanlal"><label>Type</label><select id="f2"><option>Contractor</option><option>Supplier</option><option>Other</option></select>`,
    "Add vendor",
    async () => {
      const n = $("f1").value.trim();
      if (!n) return $("f1").focus();
      if (await onServer(() => Storage.addParty(id, n, $("f2").value)))
        closeSheet();
    },
  );
}
// Asks before removing something, then removes it on the server.
function confirmRemoval(title, text, work) {
  openSheet(
    `<h2 style="margin-top:0">${title}</h2><div class="mute">${text}</div><div class="acts"><button class="btn ghost" onclick="closeSheet()">Keep it</button><button class="btn bad" onclick="S._cb()">Remove</button></div>`,
    async () => {
      if (await onServer(work)) closeSheet();
    },
  );
}
function delParty(id) {
  if (!isOwner()) return toast("Only the admin can remove a vendor.");
  if (S.bills.some((b) => b.party === id))
    return toast(
      "This vendor has bills, so it can't be removed. Delete its bills first.",
    );
  const paid = S.tx.filter((t) => t.party === id).length;
  confirmRemoval(
    "Remove this vendor?",
    paid
      ? `${paid} entries use this vendor. They stay, without the vendor's name.`
      : "This can’t be undone.",
    () => Storage.deleteParty(id),
  );
}
function addBill(id) {
  if (!canManage()) return toast("Only managers and above can add a bill.");
  const projects = acctsM();
  if (!projects.length)
    return toast("Create or get access to a project first.");
  const billId = Storage.newId();
  formSheet(
    "New bill",
    `<div class="mute">Work done or material taken that you still have to pay for.</div><label>Project</label><select id="f4">${projects.map((a) => `<option value="${a.id}">${esc(a.name)}</option>`).join("")}</select><label>Amount</label><input id="f1" inputmode="decimal"><label>Note</label><input id="f2" placeholder="e.g. Cement 25 bags"><label>Date</label><input id="f3" type="date" value="${today()}">`,
    "Add bill",
    async () => {
      const a = ev($("f1").value);
      if (!(a > 0)) return $("f1").focus();
      const bill = {
        party: id,
        proj: $("f4").value,
        amt: r2(a),
        note: $("f2").value.trim(),
        date: $("f3").value || today(),
      };
      if (await onServer(() => Storage.addBill(billId, bill))) closeSheet();
    },
  );
}
function delBill(id) {
  if (!isOwner()) return toast("Only the admin can delete a bill.");
  const b = S.bills.find((x) => x.id === id);
  if (!b) return;
  confirmRemoval(
    "Delete this bill?",
    `${money(b.amt)} · ${fmtD(b.date)}${b.note ? " · " + esc(b.note) : ""}. This can’t be undone.`,
    () => Storage.deleteBill(id),
  );
}
function payParty(id) {
  const L = acctsM();
  if (!L.length) return toast("Create or get access to a project first.");
  const txId = Storage.newId();
  formSheet(
    "Pay vendor",
    `<label>Amount</label><input id="f1" inputmode="decimal"><label>From project</label><select id="f2">${L.map((a) => `<option value="${a.id}">${esc(a.name)}</option>`).join("")}</select><label>Payment mode</label><select id="f3">${MODES.map((m) => `<option>${m}</option>`).join("")}</select><label>Note</label><input id="f4"><label>Date</label><input id="f5" type="date" value="${today()}">`,
    isAdmin() ? "Pay" : "Send for approval",
    async () => {
      const a = ev($("f1").value);
      if (!(a > 0)) return $("f1").focus();
      const p = S.parties.find((x) => x.id === id),
        n = new Date();
      const t = {
        acc: $("f2").value,
        type: "out",
        amt: r2(a),
        note: $("f4").value.trim(),
        cat:
          p.type === "Supplier"
            ? "Suppliers payment"
            : p.type === "Contractor"
              ? "Contractor’s payment"
              : "Other",
        mode: $("f3").value,
        party: id,
        date: $("f5").value || today(),
        time:
          String(n.getHours()).padStart(2, "0") +
          ":" +
          String(n.getMinutes()).padStart(2, "0"),
      };
      if (await onServer(() => Storage.addTransaction(txId, t, isAdmin())))
        closeSheet();
    },
  );
}
// Attendance is tapped quickly, one worker after another. Each tap shows at once and
// is saved in the background, in order. The screen takes the server's data again
// when the last one is done.
let MARKS_SAVING = 0,
  MARK_QUEUE = Promise.resolve();
function labDay(n) {
  const d = new Date(LD + "T12:00:00");
  d.setDate(d.getDate() + n);
  LD = ymd(d);
  render();
}
function mark(id, k) {
  if (!canManage())
    return toast("Only managers and above can update attendance.");
  const date = LD,
    day = (S.att[date] = S.att[date] || {}),
    wanted = day[id] === k ? "" : k;
  if (wanted) day[id] = wanted;
  else delete day[id];
  render();
  MARKS_SAVING++;
  MARK_QUEUE = MARK_QUEUE.then(async () => {
    try {
      await Storage.setAttendance(id, date, wanted);
    } catch (e) {
      console.warn("Attendance not saved", e);
      const l = S.labour.find((x) => x.id === id);
      toast(`${l ? l.name : "Attendance"}: ${Storage.errorText(e)}`);
    }
    MARKS_SAVING--;
    if (!MARKS_SAVING && SESSION === "ready") refresh();
  });
}
function addLab() {
  if (!canManage()) return toast("Only managers and above can add this.");
  const id = Storage.newId();
  formSheet(
    "New worker",
    `<label>Name</label><input id="f1"><label>Daily wage</label><input id="f2" inputmode="decimal">`,
    "Add worker",
    async () => {
      const n = $("f1").value.trim(),
        r = ev($("f2").value);
      if (!n) return $("f1").focus();
      if (!(r > 0)) return $("f2").focus();
      if (await onServer(() => Storage.addWorker(id, n, r2(r)))) closeSheet();
    },
  );
}
function delLab(id) {
  if (!isAdmin())
    return toast("Only an admin or accountant can remove a worker.");
  confirmRemoval(
    "Remove this worker?",
    "They leave the list from today on. Their past attendance stays.",
    () => Storage.removeWorker(id),
  );
}
function labView() {
  const day = S.att[LD] || {},
    ml = LD.slice(0, 7);
  // Removed workers still show on the days they were marked.
  const workers = S.labour.filter((l) => l.active || day[l.id]);
  let P = 0,
    A = 0,
    H = 0,
    pay = 0;
  workers.forEach((l) => {
    const c = day[l.id];
    if (c === "P" || c === "OT") P++;
    else if (c === "A") A++;
    else if (c === "H") H++;
    pay += wage(l, c);
  });
  const mon = (l) =>
    Object.keys(S.att)
      .filter((d) => d.startsWith(ml))
      .reduce((s, d) => s + wage(l, S.att[d][l.id]), 0);
  return (
    `<div class="card"><div class="drow"><button class="link" onclick="labDay(-1)">‹</button><input type="date" value="${LD}" onchange="LD=this.value||today();render()"><button class="link" onclick="labDay(1)">›</button></div></div><div class="card sum"><div class="three" style="margin:0;padding:0;border:0"><div><b class="in">${P}</b><div class="mute">Present</div></div><div><b class="out">${A}</b><div class="mute">Absent</div></div><div><b>${H}</b><div class="mute">Half day</div></div><div><b>${money(pay)}</b><div class="mute">To pay</div></div></div></div>` +
    (workers.length
      ? workers
          .map((l) => {
            const c = day[l.id],
              b = (k) =>
                `<button class="${c === k ? "on-" + k : ""}" onclick="mark('${l.id}','${k}')">${k}</button>`;
            return `<div class="card"><div class="row"><b>${esc(l.name)}</b><b>${money(wage(l, c))}</b></div><div class="mute">${money(l.rate)} a day · this month ${money(mon(l))} ${!l.active ? "· removed" : isAdmin() ? `<button class="link" onclick="delLab('${l.id}')">Remove</button>` : ""}</div><div class="chips">${b("P")}${b("A")}${b("H")}${b("OT")}</div></div>`;
          })
          .join("")
      : '<div class="empty">No workers yet.</div>') +
    `<div class="mute" style="text-align:center">P full day · H half day · OT full day plus overtime (1.5×)</div>${canManage() ? `<button class="btn fab" onclick="addLab()">+ Add worker</button>` : ""}`
  );
}

function manageProjectTeam(projectId) {
  if (!isOwner())
    return toast("Only the admin can manage project assignments.");
  const a = S.accounts.find((x) => x.id === projectId);
  if (!a) return;
  const fields = assignableMembers()
    .map((m) =>
      memberCheckbox(m, "projectmember", m.projectIds.includes(projectId)),
    )
    .join("");
  openSheet(
    `<h2 style="margin-top:0">Team · ${esc(a.name)}</h2><div class="mute">Select the managers and staff who can work in this project. They see only the projects they're assigned to. Admins and accountants always see every project.</div>${fields || '<div class="empty">No managers or staff yet.</div>'}<div class="acts"><button class="btn ghost" onclick="closeSheet()">Cancel</button><button class="btn" onclick="saveProjectTeam('${projectId}')">Save assignments</button></div>`,
    null,
  );
}
async function saveProjectTeam(projectId) {
  const boxes = [...document.querySelectorAll(".projectmember")];
  const add = boxes.filter((b) => b.checked).map((b) => b.value),
    drop = boxes.filter((b) => !b.checked).map((b) => b.value);
  if (await onServer(() => Storage.changeProjectMembers(projectId, add, drop)))
    closeSheet();
}

function teamView() {
  return (
    S.team
      .map(
        (m) =>
          `<div class="card" ${isOwner() ? `onclick="editMember('${m.id}')" style="cursor:pointer"` : ""}><div class="row"><div><b>${esc(m.name)}</b><div class="mute">${RL[m.role]} · ${esc(m.phone)}${m.active ? "" : " · Deactivated"}</div></div>${m.id === S.me ? '<span class="tag">you</span>' : ""}</div></div>`,
      )
      .join("") +
    `<div class="mute" style="margin:10px 4px"><b>Admin</b> does everything. <b>Accountant</b> approves and edits entries directly. <b>Manager</b> adds projects and entries. <b>Staff</b> adds entries only. Entries by managers and staff wait for approval.</div>${isOwner() ? `<button class="btn fab" onclick="editMember()">+ New member</button>` : ""}`
  );
}
function editMember(id) {
  if (!isOwner()) return toast("Only the admin can manage team members.");
  const m = id ? S.team.find((x) => x.id === id) : null,
    own = m && m.id === S.me,
    newId = Storage.newId();
  const assignments = S.accounts
    .map(
      (a) =>
        `<label class="row" style="justify-content:flex-start;color:var(--ink)"><input type="checkbox" class="memberproject" value="${a.id}" ${m?.projectIds?.includes(a.id) ? "checked" : ""} style="width:auto">${esc(a.name)}</label>`,
    )
    .join("");
  formSheet(
    m ? "Edit member" : "New member",
    `<label>Name</label><input id="f1" value="${esc(m ? m.name : "")}"><label>Phone number (used to log in)</label><input id="f3" type="tel" value="${esc(m ? m.phone : "")}" placeholder="10-digit number">${own ? '<div class="mute" style="margin-top:10px">Change your own password in Settings.</div>' : `<label>Role</label><select id="f2" onchange="showMemberProjects()">${["staff", "manager", "accountant", "admin"].map((r) => `<option value="${r}" ${m && m.role === r ? "selected" : ""}>${RL[r]}</option>`).join("")}</select><label>${m ? "New password (leave empty to keep the current one)" : "Password (at least 8 characters)"}</label>${passwordInput("f4", "new-password")}<div id="memberprojects"><h3>Project access</h3><div class="mute">Select every project this person works on.</div>${assignments || '<div class="mute">Create a project first.</div>'}</div>${m ? `<label class="row" style="justify-content:flex-start;color:var(--ink);margin-top:16px"><input type="checkbox" id="f5" ${m.active ? "checked" : ""} style="width:auto">Can log in</label><div class="mute">Untick this when someone leaves. Their entries stay.</div>` : ""}`}`,
    "Save",
    async () => {
      const name = $("f1").value.trim(),
        phone = Storage.cleanPhone($("f3").value);
      if (!name) return $("f1").focus();
      if (phone.length !== 10) return toast("Enter a 10-digit phone number.");
      const d = { name, phone };
      if (!own) {
        d.role = $("f2").value;
        d.password = $("f4").value;
        if ((!m || d.password) && d.password.length < 8)
          return toast("The password needs at least 8 characters.");
        if (m) d.active = $("f5").checked;
      }
      const saved = await onServer(async () => {
        if (m) await Storage.updateMember(m.id, d);
        else await Storage.addMember(newId, d);
        if (own || !["manager", "staff"].includes(d.role)) return;
        const want = checkedValues("memberproject"),
          have = m?.projectIds || [],
          person = m ? m.id : newId;
        for (const a of S.accounts) {
          if (want.includes(a.id) && !have.includes(a.id))
            await Storage.changeProjectMembers(a.id, [person], []);
          if (!want.includes(a.id) && have.includes(a.id))
            await Storage.changeProjectMembers(a.id, [], [person]);
        }
      });
      if (saved) closeSheet();
    },
  );
  showMemberProjects();
}
function showMemberProjects() {
  if ($("f2"))
    $("memberprojects").hidden = !["manager", "staff"].includes($("f2").value);
}

// ---------------- firms, for a Super Admin ----------------

function firmsView() {
  const on = S.firms.filter((f) => f.active).length;
  return `<div class="section-toolbar"><div><h2>All firms</h2><p class="mute">${S.firms.length} firms, ${on} switched on</p></div><button class="btn" onclick="addFirm()">+ New firm</button></div>${
    S.firms
      .map(
        (f) =>
          `<div class="card" onclick="editFirm('${f.id}')" style="cursor:pointer"><div class="row"><div><b>${esc(f.name)}</b><div class="mute">${f.admins.length ? "Admin: " + f.admins.map((a) => `${esc(a.name)} (${esc(a.phone)})`).join(", ") : "No active admin"}</div><div class="mute">${f.people} ${f.people === 1 ? "person" : "people"} · ${f.projects} ${f.projects === 1 ? "project" : "projects"}</div></div>${f.active ? "" : '<span class="tag p">Switched off</span>'}</div></div>`,
      )
      .join("") || '<div class="empty">No firms yet.</div>'
  }<div class="mute" style="margin:10px 4px">Each firm's admin adds its projects and team. You don't see a firm's entries or money here.</div>`;
}
// Reads the phone and password fields, or shows what's wrong and returns null.
function readLogin(passwordNeeded) {
  const phone = Storage.cleanPhone($("f3").value),
    password = $("f4").value;
  if (phone.length !== 10) return toast("Enter a 10-digit phone number."), null;
  if ((passwordNeeded || password) && password.length < 8)
    return toast("The password needs at least 8 characters."), null;
  return { phone, ...(password ? { password } : {}) };
}
const phoneField = (value = "") =>
  `<label for="f3">Phone number (used to log in)</label><input id="f3" type="tel" value="${esc(value)}" placeholder="10-digit number">`;
function addFirm() {
  const firm = Storage.newId(),
    id = Storage.newId();
  formSheet(
    "New firm",
    `<label for="f1">Firm name</label><input id="f1" maxlength="120"><h3 style="margin-top:18px">Firm admin</h3><div class="mute">This person adds the firm's projects and team. Give them the phone number and password to log in.</div><label for="f2">Name</label><input id="f2" maxlength="100">${phoneField()}<label for="f4">Password (at least 8 characters)</label>${passwordInput("f4", "new-password")}`,
    "Add firm",
    async () => {
      const firmName = $("f1").value.trim(),
        name = $("f2").value.trim();
      if (!firmName) return $("f1").focus();
      if (!name) return $("f2").focus();
      const login = readLogin(true);
      if (!login) return;
      if (
        await onServer(() => Storage.addFirm(firm, { firmName, id, name, ...login }))
      ) {
        closeSheet();
        toast(`${firmName} was added.`);
      }
    },
  );
}
function editFirm(id) {
  const f = S.firms.find((x) => x.id === id);
  formSheet(
    "Edit firm",
    `<label for="f1">Firm name</label><input id="f1" maxlength="120" value="${esc(f.name)}"><label class="row" style="justify-content:flex-start;color:var(--ink);margin-top:16px"><input type="checkbox" id="f5" ${f.active ? "checked" : ""} style="width:auto">Firm can use the app</label><div class="mute">Untick this to shut out everyone in the firm. Its data is kept.</div><h3 style="margin-top:18px">Admins</h3>${f.admins.map((a) => `<div class="row" style="margin-top:8px"><div>${esc(a.name)}<div class="mute">${esc(a.phone)}</div></div><button class="link" onclick="editFirmAdmin('${f.id}','${a.id}')">Change login</button></div>`).join("") || '<div class="mute">No active admin.</div>'}`,
    "Save",
    async () => {
      const name = $("f1").value.trim(),
        active = $("f5").checked;
      if (!name) return $("f1").focus();
      if (await onServer(() => Storage.changeFirm(id, { name, active })))
        closeSheet();
    },
  );
}
function editFirmAdmin(firmId, id) {
  const f = S.firms.find((x) => x.id === firmId),
    a = f.admins.find((x) => x.id === id);
  formSheet(
    "Change login",
    `<div class="mute">${esc(a.name)} · ${esc(f.name)}</div>${phoneField(a.phone)}<label for="f4">New password (leave empty to keep the current one)</label>${passwordInput("f4", "new-password")}<div class="mute" style="margin-top:8px">A new password logs them out on every phone.</div>`,
    "Save",
    async () => {
      const login = readLogin(false);
      if (!login) return;
      if (await onServer(() => Storage.changeFirmAdmin(id, login))) {
        closeSheet();
        toast("Login changed.");
      }
    },
  );
}

function matStock(id) {
  const l = S.mm.filter(
    (x) => x.mat === id && (!x.proj || canAccessProject(x.proj)),
  );
  return {
    r: l.filter((x) => x.kind === "in").reduce((s, x) => s + x.qty, 0),
    u: l.filter((x) => x.kind === "out").reduce((s, x) => s + x.qty, 0),
  };
}
const nf = (n) => (+n.toFixed(3)).toLocaleString();
const STOCK_NOTE = () =>
  isAdmin()
    ? ""
    : `<div class="mute" style="text-align:center">Counts only movements in your projects. The real stock can be different.</div>`;
function matView() {
  const m = V.mat && S.mats.find((x) => x.id === V.mat);
  if (!m) {
    V.mat = null;
    return (
      (S.mats.length
        ? S.mats
            .map((x) => {
              const k = matStock(x.id);
              return `<div class="card" onclick="V.mat='${x.id}';pushRoute();render();window.scrollTo(0,0)" style="cursor:pointer"><div class="row"><b>${esc(x.name)}</b><b class="${k.r - k.u <= 0 ? "out" : ""}">${nf(k.r - k.u)} ${esc(x.unit)}</b></div><div class="row mute" style="margin-top:4px"><span>Received ${nf(k.r)}</span><span>Used ${nf(k.u)}</span></div></div>`;
            })
            .join("")
        : '<div class="empty">Add materials like cement or steel to track what is on site.</div>') +
      STOCK_NOTE() +
      (canManage()
        ? `<button class="btn fab" onclick="addMat()">+ New material</button>`
        : "")
    );
  }
  const k = matStock(m.id),
    rows = S.mm
      .filter((x) => x.mat === m.id && (!x.proj || canAccessProject(x.proj)))
      .sort((a, b) => b.date.localeCompare(a.date));
  return `<div class="card sum"><div class="mute">${esc(m.name)} in stock</div><div class="big">${nf(k.r - k.u)} ${esc(m.unit)}</div><div class="three"><div><b class="in">${nf(k.r)}</b><div class="mute">Received</div></div><div><b class="out">${nf(k.u)}</b><div class="mute">Used</div></div></div></div>${STOCK_NOTE()}${canManage() ? `<div class="acts"><button class="btn ghost" onclick="moveMat('${m.id}','out')">− Used</button><button class="btn" onclick="moveMat('${m.id}','in')">+ Received</button></div>` : ""}<div class="card">${
    rows.length
      ? rows
          .map((x) => {
            const pr = S.accounts.find((a) => a.id === x.proj);
            return `<div class="tx"><div class="row"><div><b>${x.kind === "in" ? "Received" : "Used"}${pr ? " · " + esc(pr.name) : ""}</b><div class="mute">${fmtD(x.date)}${x.note ? " · " + esc(x.note) : ""} · by ${esc(x.by)}</div></div><b class="${x.kind === "in" ? "in" : "out"}">${x.kind === "in" ? "+" : "−"}${nf(x.qty)}</b></div>${isOwner() ? `<div style="text-align:right"><button class="link" style="color:var(--bad)" onclick="delMove('${x.id}')">Delete</button></div>` : ""}</div>`;
          })
          .join("")
      : '<div class="empty">No movements yet.</div>'
  }</div>${isOwner() ? `<div style="text-align:center"><button class="link" style="color:var(--bad)" onclick="delMat('${m.id}')">Remove material</button></div>` : ""}`;
}
function addMat() {
  if (!canManage()) return toast("Only managers and above can add materials.");
  const id = Storage.newId();
  formSheet(
    "New material",
    `<label>Name</label><input id="f1" placeholder="Cement"><label>Unit</label><input id="f2" list="units" placeholder="bags, kg, tonne…"><datalist id="units"><option>bags</option><option>kg</option><option>tonne</option><option>pieces</option><option>sq ft</option><option>litre</option></datalist>`,
    "Add material",
    async () => {
      const n = $("f1").value.trim(),
        u = $("f2").value.trim() || "units";
      if (!n) return $("f1").focus();
      if (await onServer(() => Storage.addMaterial(id, n, u))) closeSheet();
    },
  );
}
function moveMat(id, kind) {
  if (!canManage())
    return toast("Only managers and above can update material stock.");
  const m = S.mats.find((x) => x.id === id),
    moveId = Storage.newId();
  formSheet(
    kind === "in" ? "Material received" : "Material used",
    `<label>Quantity (${esc(m.unit)})</label><input id="f1" inputmode="decimal"><label>Project / site</label><select id="f2"><option value="">Not specified</option>${acctsM()
      .map((a) => `<option value="${a.id}">${esc(a.name)}</option>`)
      .join(
        "",
      )}</select><label>Note</label><input id="f3" placeholder="Supplier, challan no., use…"><label>Date</label><input id="f4" type="date" value="${today()}">`,
    "Save",
    async () => {
      const q = ev($("f1").value);
      if (!(q > 0)) return $("f1").focus();
      const move = {
        mat: id,
        proj: $("f2").value,
        kind,
        qty: q,
        note: $("f3").value.trim(),
        date: $("f4").value || today(),
      };
      // The server refuses to use more than there is.
      if (await onServer(() => Storage.addStockMove(moveId, move)))
        closeSheet();
    },
  );
}
function delMove(id) {
  if (!isOwner()) return toast("Only the admin can delete stock movements.");
  confirmRemoval("Delete this stock movement?", "This can’t be undone.", () =>
    Storage.deleteStockMove(id),
  );
}
function delMat(id) {
  if (!isOwner()) return toast("Only the admin can remove a material.");
  const n = S.mm.filter((x) => x.mat === id).length;
  confirmRemoval(
    "Remove this material?",
    n
      ? `Its ${n} stock movements are deleted too. This can’t be undone.`
      : "This can’t be undone.",
    () => Storage.deleteMaterial(id),
  );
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
