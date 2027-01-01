// Vendors, outstanding bills, payments and funding sources.
// Classic script: inline event handlers and existing shared bindings remain compatible.

function srcView() {
  let h = `<div class="mute" style="margin:6px 0">Where money comes from. Link an entry to a source, or leave it unlinked.</div>`;
  if (!S.sources.length) h += `<div class="empty">No sources yet.</div>`;
  S.sources.forEach((s) => {
    const l = S.tx.filter((t) => t.src === s.id && canAccessProject(t.acc));
    const tot = l.reduce((a, t) => a + (t.type === "in" ? t.amt : -t.amt), 0);
    const accs = new Set(l.map((t) => t.acc)).size;
    h += `<div class="card"><div class="row"><div><b>${esc(s.name)}</b><div class="mute">${l.length} entries in ${accs} project${accs === 1 ? "" : "s"}</div></div>${seesAllEntries() ? `<div><b>${money(tot)}</b></div>` : ""}</div>${isOwner() ? `<div style="text-align:right"><button class="link" style="color:var(--bad)" onclick="delSrc('${s.id}')">Remove</button></div>` : ""}</div>`;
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

function partyView() {
  const p = V.party && S.parties.find((x) => x.id === V.party);
  if (!p) {
    V.party = null;
    return (
      (S.parties.length
        ? S.parties
            .map(
              (x) =>
                `<div class="card" onclick="V.party='${x.id}';pushRoute();render();window.scrollTo(0,0)" style="cursor:pointer"><div class="row"><div><b>${esc(x.name)}</b><div class="mute">${x.type}</div></div>${seesAllEntries() ? `<div><b class="out">${money(ptBill(x.id) - ptPaid(x.id))}</b><div class="mute" style="text-align:right">To pay</div></div>` : ""}</div></div>`,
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
  return `<div class="card sum">${seesAllEntries() ? `<div class="mute">${p.type} · To pay</div><div class="big">${money(b - d)}</div>` : `<div class="mute">${p.type} · You see only the payments you added.</div>`}<div class="three"><div><b>${money(b)}</b><div class="mute">Billed</div></div><div><b class="in">${money(d)}</b><div class="mute">${seesAllEntries() ? "Paid" : "Paid by you"}</div></div></div></div><div class="acts">${canManage() ? `<button class="btn ghost" onclick="addBill('${p.id}')">+ Bill</button>` : ""}<button class="btn" onclick="payParty('${p.id}')">Pay</button></div><div class="card">${rows.length ? rows.map((r) => `<div class="tx"><div class="row"><div><b>${esc(r.l)}</b><div class="mute">${fmtD(r.d)}</div></div><b class="${r.c}">${money(r.a)}</b></div>${r.id && isOwner() ? `<div style="text-align:right"><button class="link" style="color:var(--bad)" onclick="delBill('${r.id}')">Delete</button></div>` : ""}</div>`).join("") : '<div class="empty">No bills or payments yet.</div>'}</div>${isOwner() ? `<div style="text-align:center"><button class="link" style="color:var(--bad)" onclick="delParty('${p.id}')">Remove vendor</button></div>` : ""}`;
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

const payParty = (id) =>
  paySheet("Pay vendor", {
    party: id,
    cat:
      {
        Supplier: "Suppliers payment",
        Contractor: "Contractor’s payment",
      }[S.parties.find((p) => p.id === id).type] || "Other",
  });

// Pays a vendor or a worker. to: { party or worker, cat }
function paySheet(title, to) {
  const L = acctsM();
  if (!L.length) return toast("Create or get access to a project first.");
  const txId = Storage.newId();
  formSheet(
    title,
    `<label>Amount</label><input id="f1" inputmode="decimal"><label>From project</label><select id="f2">${L.map((a) => `<option value="${a.id}">${esc(a.name)}</option>`).join("")}</select><label>Payment mode</label><select id="f3">${MODES.map((m) => `<option>${m}</option>`).join("")}</select><label>Note</label><input id="f4"><label>Date</label><input id="f5" type="date" value="${today()}">${ownLimit() > 0 && ownLimit() < Infinity ? `<div class="mute">Payments above ${money(ownLimit())} wait for approval.</div>` : ""}`,
    ownLimit() > 0 ? "Pay" : "Send for approval",
    async () => {
      const a = ev($("f1").value);
      if (!(a > 0)) return $("f1").focus();
      const n = new Date();
      const t = {
        acc: $("f2").value,
        type: "out",
        amt: r2(a),
        note: $("f4").value.trim(),
        ...to,
        mode: $("f3").value,
        date: $("f5").value || today(),
        time:
          String(n.getHours()).padStart(2, "0") +
          ":" +
          String(n.getMinutes()).padStart(2, "0"),
      };
      const direct = t.amt <= ownLimit();
      if (await onServer(() => Storage.addTransaction(txId, t, direct))) {
        closeSheet();
        if (!direct) toast("Sent for approval.");
      }
    },
  );
}
