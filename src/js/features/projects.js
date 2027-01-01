// Project navigation, creation, detail and deletion.
// Classic script: inline event handlers and existing shared bindings remain compatible.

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

function accView() {
  const a = S.accounts.find((x) => x.id === V.acc);
  return `${listBlock(a.id)}<div class="card project-team-compact"><div class="row"><b>Project team</b>${isOwner() ? `<button class="link" onclick="manageProjectTeam('${a.id}')">Manage</button>` : ""}</div><div class="project-members">${projectMembers(a.id)
    .map((m) => `<span class="tag">${esc(m.name)} · ${RL[m.role]}</span>`)
    .join("") || '<span class="mute">No assigned members</span>'}</div></div><div class="project-delete">${isOwner() ? `<button class="link" style="color:var(--bad)" onclick="delAcc('${a.id}')">Delete this project</button>` : ""}</div>`;
}

function navigateProject(id) {
  if (!canAccessProject(id)) return toast("You are not assigned to this project.");
  V.tab = "acc"; V.acc = id; V.party = null; V.mat = null; V.worker = null;
  pushRoute(); render(); window.scrollTo(0,0);
}

function chooseEntryProject() {
  const projects = acctsM();
  if (!projects.length) return toast("Create or get access to a project first.");
  if (projects.length === 1) { navigateProject(projects[0].id); return editTx(); }
  formSheet("New cash entry", `<label for="entryProject">Select project</label><select id="entryProject">${projects.map(a=>`<option value="${esc(a.id)}">${esc(a.name)}</option>`).join("")}</select>`, "Continue", () => { const id = $("entryProject").value; closeSheet(); navigateProject(id); editTx(); });
}

function accList() {
  const L = acctsM();
  return `<div class="section-toolbar"><div><h2>All projects</h2><p class="mute">${L.length} accessible projects</p></div>${canManage()?'<button class="btn" onclick="addAcc()">+ New project</button>':""}</div><div class="project-grid">${L.length ? L.map(a => {
    const l=S.tx.filter(t=>t.acc===a.id && t.status!=="pending"), i=sumT(l,"in"),o=sumT(l,"out");
    return `<button class="project-card" onclick="openAcc('${a.id}')"><div class="row"><span class="project-mark">${rkIcon("Building2")}</span><span class="tag">${esc(kindLabel[a.kind]||"Project")}</span></div><h3>${esc(a.name)}</h3>${seesAllEntries() ? `<div class="mute">Net approved balance</div><div class="project-balance">${money(i-o)}</div><div class="project-stats"><div><small>Cash in</small><b class="in">${money(i)}</b></div><div><small>Cash out</small><b class="out">${money(o)}</b></div></div>` : ""}<div class="project-card-foot"><span>${l.length} ${seesAllEntries() ? "approved entries" : "approved entries by you"}</span><span>Open project ${rkIcon("ArrowRight")}</span></div></button>`;
  }).join("") : `<div class="empty">${canManage()?"No projects yet.":"You aren't assigned to a project yet. Ask the admin to add you."}</div>`}</div>`;
}
