// Transaction forms, receipts, mobile rows and ledger search/period filters.
// Classic script: inline event handlers and existing shared bindings remain compatible.

function delTx(id) {
  const t = S.tx.find((x) => x.id === id);
  if (!t || !canAccessProject(t.acc))
    return toast("You are not assigned to this project.");
  const reqId = Storage.newId(),
    direct = mayDecide(t);
  openSheet(
    `<h2 style="margin-top:0">Delete this entry?</h2><div class="mute">${direct ? "This can’t be undone." : "This has to be approved before it is removed."}</div><div class="acts"><button class="btn ghost" onclick="closeSheet()">Keep it</button><button class="btn bad" onclick="S._cb()">${direct ? "Delete" : "Ask for approval"}</button></div>`,
    async () => {
      if (
        await onServer(() =>
          direct
            ? Storage.deleteTransaction(id)
            : Storage.requestDelete(reqId, id),
        )
      )
        closeSheet();
    },
  );
}

let E = {};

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
    unseenOption(t?.src, S.sources) +
    S.sources
      .map(
        (s) =>
          `<option value="${s.id}" ${t && t.src === s.id ? "selected" : ""}>${esc(s.name)}</option>`,
      )
      .join("");
  const staffEdit = t && !mayDecide(t);
  openSheet(
    `<div class="ebar"><button class="link" style="font-size:26px" onclick="closeSheet()" aria-label="Back">←</button><h2 id="etitle" style="margin:0"></h2></div>
  <div class="card"><div class="pills"><button class="pill" id="pin" onclick="setT('in')">Cash In</button><button class="pill" id="pout" onclick="setT('out')">Cash Out</button></div>
  <div class="drow"><button class="link" onclick="stepD(-1)" aria-label="Previous day">‹</button><input id="f5" type="date" value="${t ? t.date : today()}"><button class="link" onclick="stepD(1)" aria-label="Next day">›</button><input id="f6" type="time" value="${t && t.time ? t.time : hm}"></div>
  <label id="alab"></label><input id="f2" inputmode="decimal" placeholder="Amount, or type 500+250" oninput="calcShow()" value="${t ? t.amt : ""}"><div class="mute" id="acalc"></div>
  <label>Notes</label><input id="f3" value="${esc(t ? t.note : "")}" placeholder="What was it for?">
  <label>Description / Category</label><select id="f7pick" onchange="setCatFromList(this.value)"><option value="">Choose a category…</option>${[...new Set([...DC(), ...cats, ...(t && t.cat ? [t.cat] : [])])].map((c) => `<option value="${esc(c)}" ${t && t.cat === c ? "selected" : ""}>${esc(c)}</option>`).join("")}<option value="__custom__">＋ Enter a different category</option></select><input id="f7" value="${esc(t ? t.cat : "")}" placeholder="Selected category or type your own" autocomplete="off" style="margin-top:8px">
  ${bizFields(t)}<label>Source (optional)</label><select id="f4">${srcs}</select>
  ${staffEdit ? "" : `<label>Bill photo (optional)</label><div class="row" style="justify-content:flex-start"><button class="btn ghost sm" onclick="$('pfile').click()">Add photo</button><input type="file" id="pfile" accept="image/*" hidden onchange="pickPhoto(this.files[0])"><img id="pprev" alt="Bill" style="height:56px;border-radius:8px;display:none"><button class="link" id="prm" onclick="setPhoto('')" style="${E.photo ? "" : "display:none"}">Remove</button></div>`}</div>
  ${!staffEdit && ownLimit() > 0 && ownLimit() < Infinity && !t ? `<div class="mute">Entries above ${money(ownLimit())} wait for approval.</div>` : ""}${staffEdit ? `<div class="mute">You can’t change this entry directly. Your change will be sent for approval.</div>` : ""}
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
    // The list holds vendors and workers; workers start with "w:".
    party: $("f9").value.startsWith("w:") ? "" : $("f9").value,
    worker: $("f9").value.startsWith("w:") ? $("f9").value.slice(2) : "",
  };
  const t = E.t;
  let changed = true;
  const direct = t ? mayDecide(t, amt) : amt <= ownLimit();
  // A change request can't carry a photo, so don't drop it without saying so.
  if (t && !direct && mayDecide(t) && E.photo !== (t.photo ? "keep" : "")) {
    $("emsg").textContent =
      "This amount needs approval. Save the bill photo first, then change the amount.";
    return;
  }
  $("emsg").textContent = "Saving…";
  const saved = await onServer(async () => {
    if (!t) await Storage.addTransaction(E.id, { ...d, acc: V.acc }, direct);
    else if (direct) await Storage.updateTransaction(t.id, d);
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
    $("emsg").textContent = direct
      ? "Saved. Add the next entry."
      : "Sent for approval. Add the next entry.";
    $("f2").focus();
  } else {
    closeSheet();
    if (!direct) toast("Sent for approval.");
  }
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

const _todayISO = ymd(new Date());

const F = {
  q: "",
  p: "all",
  dayDate: _todayISO,
  weekDate: _todayISO,
  monthValue: _todayISO.slice(0, 7),
  yearValue: String(new Date().getFullYear()),
};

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
          payee(t)?.name,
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
  return `<div class="card sum ledger-summary"><div class="ledger-summary-caption">${seesAllEntries() ? "Approved totals for matching entries" : "Your own approved entries"}</div><div id="ledger-totals" aria-live="polite">${ledgerTotalsHtml(entries)}</div></div>`;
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

const DC = () => [
  "Contractor’s payment",
  "Suppliers payment",
  "Petty cash",
  "Labour wages",
  "Material",
  "Client payment",
];

const MODES = ["Cash", "Cheque", "UPI", "Bank"];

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

// Keeps a vendor, worker or source that this person can't see when they save the entry.
const unseenOption = (id, list, prefix = "") =>
  id && !list.some((x) => x.id === id)
    ? `<option value="${prefix}${id}" selected>Not visible to you</option>`
    : "";

function bizFields(t) {
  const par = `<label>Paid to / received from</label><select id="f9"><option value="">Nobody</option>${unseenOption(t?.party, S.parties)}${unseenOption(t?.worker, S.labour, "w:")}${S.parties.map((p) => `<option value="${p.id}" ${t && t.party === p.id ? "selected" : ""}>${esc(p.name)} (${p.type})</option>`).join("")}${S.labour
    .filter((l) => l.active || (t && t.worker === l.id))
    .map((l) => `<option value="w:${l.id}" ${t && t.worker === l.id ? "selected" : ""}>${esc(l.name)} (Labour)</option>`)
    .join("")}</select>`;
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

function txRow(t, sa) {
  const p = S.reqs.find((r) => r.tx === t.id),
    a = S.accounts.find((x) => x.id === t.acc) || {},
    pt = payee(t),
    pd = t.status === "pending",
    lock = p || (pd && !mayDecide(t));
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
    </div>${decisionButtons(t, p)}</div>`;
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
        await Storage.addTransaction(newId, { ...t, acc, photo }, t.amt <= ownLimit());
      });
      if (!saved) return;
      closeSheet();
      toast(t.amt <= ownLimit() ? "Transaction copied." : "Copy sent for approval.");
    },
  );
}
