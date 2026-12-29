// Super Admin firm management.
// Classic script: inline event handlers and existing shared bindings remain compatible.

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
