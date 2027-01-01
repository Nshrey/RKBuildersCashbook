// Team members and project assignments.
// Classic script: inline event handlers and existing shared bindings remain compatible.

// People who only see the projects they're assigned to. Admins and Accountants see all.
const assignableMembers = () =>
  S.team.filter((m) => m.active && ["manager", "staff"].includes(m.role));

const memberCheckbox = (m, cls, checked) =>
  `<label class="row" style="justify-content:flex-start;color:var(--ink)"><input type="checkbox" class="${cls}" value="${m.id}" ${checked ? "checked" : ""} style="width:auto">${esc(m.name)} <span class="mute">· ${RL[m.role]}</span></label>`;

const checkedValues = (cls) =>
  [...document.querySelectorAll(`.${cls}:checked`)].map((x) => x.value);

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
          `<div class="card" ${isOwner() ? `onclick="editMember('${m.id}')" style="cursor:pointer"` : ""}><div class="row"><div><b>${esc(m.name)}</b><div class="mute">${RL[m.role]} · ${esc(m.phone)}${m.active ? "" : " · Deactivated"}</div></div>${m.id === S.me ? '<span class="tag">you</span>' : ""}</div>${isOwner() && m.role !== "admin" ? `${accessSummary(m)}<button class="btn ghost sm" style="margin-top:10px" onclick="event.stopPropagation();accessSheet('${m.id}')">Access and limits</button>` : ""}</div>`,
      )
      .join("") +
    `<div class="mute" style="margin:10px 4px"><b>Admin</b> does everything. <b>Accountant</b> works in every project and approves entries. <b>Manager</b> adds projects and entries. <b>Staff</b> adds entries only. ${isOwner() ? "Use <b>Access and limits</b> to choose what each person sees, and up to what amount they need no approval or can approve others." : ""}</div>${isOwner() ? `<button class="btn fab" onclick="editMember()">+ New member</button>` : ""}`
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
      if (!saved) return;
      closeSheet();
      // A new person, or a new role, starts with the usual access for that role.
      if (!own && d.role !== "admin" && d.role !== m?.role)
        accessSheet(m ? m.id : newId);
    },
  );
  showMemberProjects();
}

function showMemberProjects() {
  if ($("f2"))
    $("memberprojects").hidden = !["manager", "staff"].includes($("f2").value);
}
