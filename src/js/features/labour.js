// Labour register, attendance, overtime, wages and each worker's own record.
// Classic script: inline event handlers and existing shared bindings remain compatible.

// Day worked = 1, half day = 0.5. Overtime is typed in by hand and never calculated.
const DAY_PART = { P: 1, H: 0.5, A: 0 };
const MARK_NAME = { P: "Full day", H: "Half day", A: "Absent" };
const PERIODS = [
  ["day", "Day"],
  ["week", "Week"],
  ["month", "Month"],
  ["all", "All"],
];

// What the list and a worker's page are showing. They have their own period.
const LIST = { p: "day", date: today(), q: "" };
const RECORD = { p: "month", date: today() };

const overtime = (id, date) => S.ot[date]?.[id] || { hours: 0, amt: 0 };
const dayPay = (l, date) =>
  l.rate * (DAY_PART[S.att[date]?.[l.id]] || 0) + overtime(l.id, date).amt;
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const overtimeText = (o) =>
  [o.hours ? plural(o.hours, "hour") : "", o.amt ? money(o.amt) : ""]
    .filter(Boolean)
    .join(" · ");

// ---------------- periods ----------------

// First and last day shown. Weeks run Monday to Sunday, as in Payments.
function labRange({ p, date }) {
  if (p === "all") return ["", "9999-12-31"];
  if (p === "day") return [date, date];
  const d = new Date(date + "T12:00:00");
  if (p === "month")
    return [
      date.slice(0, 7) + "-01",
      ymd(new Date(d.getFullYear(), d.getMonth() + 1, 0)),
    ];
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  const end = new Date(d);
  end.setDate(end.getDate() + 6);
  return [ymd(d), ymd(end)];
}

function labStep(view, n) {
  const d = new Date(view.date + "T12:00:00");
  if (view.p === "month") d.setMonth(d.getMonth() + n, 1);
  else d.setDate(d.getDate() + n * (view.p === "week" ? 7 : 1));
  view.date = ymd(d);
  render();
}

function labPick(view, value) {
  view.date = !value ? today() : value.length === 7 ? value + "-01" : value;
  render();
}

// name: the variable the buttons change, LIST or RECORD
function periodPicker(name, view) {
  const chips = `<div class="chips lab-periods">${PERIODS.map(
    ([p, label]) =>
      `<button class="${view.p === p ? "on" : ""}" aria-pressed="${view.p === p}" onclick="${name}.p='${p}';render()">${label}</button>`,
  ).join("")}</div>`;
  if (view.p === "all") return chips;
  const month = view.p === "month";
  const [from, to] = labRange(view);
  return `${chips}<div class="drow"><button class="link" onclick="labStep(${name},-1)" aria-label="Previous ${view.p}">‹</button><input type="${month ? "month" : "date"}" aria-label="Choose a ${view.p}" value="${month ? view.date.slice(0, 7) : view.date}" onchange="labPick(${name},this.value)"><button class="link" onclick="labStep(${name},1)" aria-label="Next ${view.p}">›</button></div>${view.p === "week" ? `<div class="mute">${fmtD(from)} to ${fmtD(to)}</div>` : ""}`;
}

// ---------------- totals ----------------

const markedDays = (id, [from, to]) =>
  Object.keys(S.att)
    .filter((d) => d >= from && d <= to && S.att[d][id])
    .sort();

// Days, overtime and wages of some workers in a period.
function labTotals(workers, range) {
  const sum = { P: 0, H: 0, A: 0, hours: 0, amt: 0, pay: 0 };
  for (const l of workers)
    for (const d of markedDays(l.id, range)) {
      const o = overtime(l.id, d);
      sum[S.att[d][l.id]]++;
      sum.hours = r2(sum.hours + o.hours);
      sum.amt += o.amt;
      sum.pay += dayPay(l, d);
    }
  return sum;
}

const labTotalsCard = (s, title = "") =>
  `<div class="card sum">${title ? `<div class="mute">${title}</div>` : ""}<div class="three lab-totals"><div><b class="in">${s.P}</b><div class="mute">Full day</div></div><div><b>${s.H}</b><div class="mute">Half day</div></div><div><b class="out">${s.A}</b><div class="mute">Absent</div></div><div><b>${s.hours || 0}</b><div class="mute">OT hours</div></div><div><b>${money(s.amt)}</b><div class="mute">OT amount</div></div><div><b>${money(s.pay)}</b><div class="mute">Wages earned</div></div></div></div>`;

const labPayments = (id) =>
  S.tx
    .filter((t) => t.worker === id && canAccessProject(t.acc))
    .sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));

// Money a worker gave back counts against what they were paid.
const paidSum = (tx) => sumT(tx, "out") - sumT(tx, "in");

// ---------------- marking attendance ----------------

// Attendance is tapped quickly, one worker after another. Each tap shows at once and
// is saved in the background, in order. The screen takes the server's data again
// when the last one is done.
let MARKS_SAVING = 0,
  MARK_QUEUE = Promise.resolve();

function mark(id, k) {
  if (!canManage())
    return toast("Only managers and above can update attendance.");
  const date = LIST.date,
    day = (S.att[date] = S.att[date] || {}),
    wanted = day[id] === k ? "" : k;
  // These would throw the overtime away without saying so.
  if ((!wanted || wanted === "A") && overtimeText(overtime(id, date)))
    return toast("This day has overtime. Clear the overtime first.");
  if (wanted) day[id] = wanted;
  else delete day[id];
  drawLab();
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

function overtimeSheet(id) {
  if (!canManage()) return toast("Only managers and above can add overtime.");
  const date = LIST.date,
    l = S.labour.find((x) => x.id === id),
    o = overtime(id, date);
  if (!["P", "H"].includes(S.att[date]?.[id]))
    return toast("Mark a full day (P) or half day (H) first, then add overtime.");
  formSheet(
    "Overtime",
    `<div class="mute">${esc(l.name)} · ${fmtD(date)}</div><label for="f1">Overtime hours</label><input id="f1" inputmode="decimal" value="${o.hours || ""}"><label for="f2">Overtime amount</label><input id="f2" inputmode="decimal" value="${o.amt || ""}"><div class="mute">The amount is added to the day's wage. The hours are only a record. Leave both empty to clear the overtime.</div><div class="errmsg" id="otmsg" role="alert"></div>`,
    "Save overtime",
    async () => {
      const number = (field) => ($(field).value.trim() ? r2(ev($(field).value)) : 0);
      const hours = number("f1"),
        amt = number("f2");
      if (!(hours >= 0 && hours <= 24)) {
        $("otmsg").textContent = "Enter hours between 0 and 24.";
        return $("f1").focus();
      }
      if (!(amt >= 0)) {
        $("otmsg").textContent = "Enter the amount as a number.";
        return $("f2").focus();
      }
      // The day's mark has to be saved before its overtime.
      if (
        await onServer(async () => {
          await MARK_QUEUE;
          await Storage.setOvertime(id, date, hours, amt);
        })
      )
        closeSheet();
    },
  );
}

// ---------------- workers ----------------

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
    "They leave the list from today on. Their past attendance and payments stay.",
    () => Storage.removeWorker(id),
  );
}

const payWorker = (id) =>
  paySheet("Pay worker", { worker: id, cat: "Labour wages" });

function openWorker(id) {
  // Keeps the period from the list; one day is too little for a worker's record.
  RECORD.p = LIST.p === "day" ? "month" : LIST.p;
  RECORD.date = LIST.date;
  V.worker = id;
  pushRoute();
  render();
  window.scrollTo(0, 0);
}

function openAttendanceDay(date) {
  Object.assign(LIST, { p: "day", date, q: "" });
  go("lab");
}

// ---------------- screens ----------------

function labView() {
  const l = V.worker && S.labour.find((x) => x.id === V.worker);
  if (l) return workerView(l);
  V.worker = null;
  return `<div class="card"><input id="labq" type="search" aria-label="Search labour" placeholder="Search labour by name" value="${esc(LIST.q)}" oninput="LIST.q=this.value;drawLab()">${periodPicker("LIST", LIST)}</div><div id="lablist">${labList()}</div>${canManage() ? `<button class="btn fab" onclick="addLab()">+ Add worker</button>` : ""}`;
}

// Redraws only the workers, so the search box keeps its cursor.
function drawLab() {
  if ($("lablist")) $("lablist").innerHTML = labList();
}

function labList() {
  const range = labRange(LIST),
    oneDay = LIST.p === "day",
    q = LIST.q.trim().toLowerCase();
  // Removed workers still show for the days they were marked, and in a search.
  const workers = S.labour.filter((l) =>
    q
      ? l.name.toLowerCase().includes(q)
      : l.active || markedDays(l.id, range).length,
  );
  if (!workers.length)
    return `<div class="empty">${q ? "No labour found with this name." : "No workers yet."}</div>`;
  const card = (l) => {
    const s = labTotals([l], range),
      c = S.att[LIST.date]?.[l.id],
      o = overtimeText(oneDay ? overtime(l.id, LIST.date) : s),
      b = (k) =>
        `<button class="${c === k ? "on-" + k : ""}" aria-pressed="${c === k}" title="${MARK_NAME[k]}" onclick="mark('${l.id}','${k}')">${k}</button>`;
    return `<div class="card"><div class="row"><b>${esc(l.name)}</b><b>${money(s.pay)}</b></div><div class="mute">${money(l.rate)} a day${l.active ? "" : " · removed"} <button class="link" onclick="openWorker('${l.id}')">View record</button></div>${
      oneDay
        ? `<div class="chips">${b("P")}${b("A")}${b("H")}<button class="${o ? "on-OT" : ""}" onclick="overtimeSheet('${l.id}')">${o ? "OT " + o : "+ OT"}</button></div>`
        : `<div class="mute">${plural(s.P, "full day")} · ${plural(s.H, "half day")} · ${s.A} absent${o ? " · OT " + o : ""}</div>`
    }</div>`;
  };
  return `${labTotalsCard(labTotals(workers, range))}<div class="lab-cards">${workers.map(card).join("")}</div>${oneDay ? `<div class="mute" style="text-align:center">P full day · A absent · H half day · OT overtime you enter yourself</div>` : ""}`;
}

function workerView(l) {
  const range = labRange(RECORD),
    [from, to] = range,
    payments = labPayments(l.id),
    shown = payments.filter((t) => t.date >= from && t.date <= to),
    earned = labTotals([l], ["", "9999-12-31"]).pay,
    paid = paidSum(payments),
    due = r2(earned - paid),
    waiting = payments.filter((t) => t.status === "pending").length;
  // Managers and staff only see payments from their own projects, so a balance worked
  // out from those could be too high.
  const allPayments = isAdmin() && seesAllEntries();
  const balance = allPayments
    ? `<div class="mute">${due < 0 ? "Paid in advance" : "Pending payment"}</div><div class="big">${money(Math.abs(due))}</div>`
    : `<div class="mute">You see payments from your own ${seesAllEntries() ? "projects" : "entries"} only. Ask the admin for the pending amount.</div>`;
  const days = markedDays(l.id, range)
    .reverse()
    .map((d) => {
      const o = overtimeText(overtime(l.id, d));
      return `<div class="tx"><div class="row"><div><b>${fmtD(d)}</b><div class="mute">${MARK_NAME[S.att[d][l.id]]}${o ? " · OT " + o : ""}${canManage() ? ` <button class="link" onclick="openAttendanceDay('${d}')">Change</button>` : ""}</div></div><b>${money(dayPay(l, d))}</b></div></div>`;
    })
    .join("");
  const paidRows = shown
    .map((t) => {
      const project = S.accounts.find((a) => a.id === t.acc);
      return `<div class="tx"><div class="row"><div><b>${t.type === "out" ? "Paid" : "Returned"}${t.mode ? " · " + esc(t.mode) : ""}${t.status === "pending" ? " (pending approval)" : ""}</b><div class="mute">${[fmtD(t.date), project?.name, t.note].filter(Boolean).map(esc).join(" · ")}</div></div><b class="${t.type === "out" ? "in" : "out"}">${money(t.amt)}</b></div></div>`;
    })
    .join("");
  return `<div class="card sum"><div class="mute">${money(l.rate)} a day${l.active ? "" : " · removed"}</div>${balance}<div class="three"><div><b>${money(earned)}</b><div class="mute">Earned so far</div></div><div><b class="in">${money(paid)}</b><div class="mute">${allPayments ? "Paid so far" : seesAllEntries() ? "Paid from your projects" : "Paid by you"}</div></div></div>${waiting ? `<div class="mute">${plural(waiting, "payment")} waiting for approval, not counted yet.</div>` : ""}</div><div class="acts"><button class="btn" onclick="payWorker('${l.id}')">Pay</button></div><div class="card" style="margin-top:12px">${periodPicker("RECORD", RECORD)}</div>${labTotalsCard(labTotals([l], range))}<h2>Attendance</h2><div class="card">${days || '<div class="empty">No attendance in this period.</div>'}</div><h2>Payments</h2><div class="card">${paidRows || '<div class="empty">No payments in this period.</div>'}</div>${isAdmin() && l.active ? `<div style="text-align:center"><button class="link" style="color:var(--bad)" onclick="delLab('${l.id}')">Remove worker</button></div>` : ""}`;
}
