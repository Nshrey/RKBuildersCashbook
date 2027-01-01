// Entry and change-request approval workflows.
// Classic script: inline event handlers and existing shared bindings remain compatible.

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
    worker: ["Labour", (v) => S.labour.find((l) => l.id === v)?.name],
    src: ["Source", srcName],
    acc: ["Project", (v) => S.accounts.find((a) => a.id === v)?.name],
  };
  return Object.keys(data)
    .map((k) => {
      const [label, text] = show[k];
      const say = (v) => (v ? esc(text(v) || "Not visible to you") : "none");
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
  let h = approveLimit()
    ? ""
    : `<div class="mute" style="margin:6px 0">Someone who can approve will look at these.</div>`;
  visibleReqs.forEach((r) => {
    const t = S.tx.find((x) => x.id === r.tx);
    const a = S.accounts.find((x) => x.id === t.acc);
    h += `<div class="card"><div class="row"><b>${r.action === "delete" ? "Delete entry" : "Edit entry"}</b><span class="tag">${fmtD(r.date)}</span></div><div class="mute">${esc(a ? a.name : "")} · ${esc(t.note || "No note")} · ${t.type === "in" ? "+" : "−"}${money(t.amt)} · asked by ${esc(r.who)}</div>${r.action === "edit" ? changeLines(t, r.data) : ""}${mayResolve(r, t) ? `<div class="acts"><button class="btn ghost sm" onclick="resolve('${r.id}',false)">Decline</button><button class="btn sm" onclick="resolve('${r.id}',true)">Approve</button></div>` : needsHigher()}</div>`;
  });
  return h;
}

function resolve(id, ok) {
  const r = S.reqs.find((x) => x.id === id),
    t = r && S.tx.find((x) => x.id === r.tx);
  if (!t) return;
  if (!mayResolve(r, t)) return toast("This needs someone with a higher limit.");
  return onServer(() => Storage.decideRequest(r, ok));
}

// Shown to approvers on what is above their limit, or is their own.
const needsHigher = () =>
  approveLimit()
    ? `<div class="mute">Needs approval by someone with a higher limit.</div>`
    : "";

const pendT = () => S.tx.filter((t) => t.status === "pending");

function visiblePending() {
  const ids = new Set(acctsM().map(a => a.id));
  return S.tx.filter(t => ids.has(t.acc) && t.status === "pending").length +
    S.reqs.filter(r => S.tx.some(t => t.id === r.tx && ids.has(t.acc))).length;
}

// Approve and reject buttons for an entry that is waiting, or has a change waiting.
function decisionButtons(t, request) {
  if (t.status === "pending" && !mayDecide(t)) return "";
  if (t.status === "pending")
    return `<div class="acts"><button class="btn ghost sm" onclick="decide('${t.id}',false)">Reject</button><button class="btn sm" onclick="decide('${t.id}',true)">Approve</button></div>`;
  if (!request || !mayResolve(request, t)) return "";
  return `<div class="mute">Asked by ${esc(request.who)}</div>${request.action === "edit" ? changeLines(t, request.data) : ""}<div class="acts"><button class="btn ghost sm" onclick="resolve('${request.id}',false)">Decline ${request.action}</button><button class="btn sm" onclick="resolve('${request.id}',true)">Approve ${request.action}</button></div>`;
}

function reqView() {
  const line = (t) => {
    const a = S.accounts.find((x) => x.id === t.acc) || {},
      pr = payee(t);
    return `<div class="row"><b>${t.type === "in" ? "Cash In" : "Cash Out"}</b><b class="${t.type}">${money(t.amt)}</b></div><div class="mute">${esc(a.name)}${pr ? " · " + esc(pr.name) : ""}${t.note ? " · " + esc(t.note) : ""} · by ${esc(t.by)} · ${fmtD(t.date)}</div>`;
  };
  const pt = pendT().filter(t => canAccessProject(t.acc));
  const waiting = pt
    .map(
      (t) =>
        `<div class="card">${line(t)}${t.photo ? `<button class="link" onclick="viewBill('${t.id}')">View bill</button>` : ""}${mayDecide(t) ? `<div class="acts"><button class="btn ghost sm" onclick="decide('${t.id}',false)">Reject</button><button class="btn sm" onclick="decide('${t.id}',true)">Approve</button></div>` : needsHigher()}</div>`,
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
  const t = S.tx.find((x) => x.id === id);
  if (!t || !mayDecide(t)) return toast("This needs someone with a higher limit.");
  if (await onServer(() => Storage.decideTransaction(id, ok)))
    toast(
      ok ? "Entry approved." : "Entry rejected. It's listed under Approvals.",
    );
}
