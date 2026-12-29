// Materials and stock movements.
// Classic script: inline event handlers and existing shared bindings remain compatible.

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
