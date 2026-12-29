// Labour register, attendance and wage calculations.
// Classic script: inline event handlers and existing shared bindings remain compatible.

let LD = today();

const LW = { P: 1, H: 0.5, OT: 1.5, A: 0 };

const wage = (l, c) => (c ? l.rate * LW[c] : 0);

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
