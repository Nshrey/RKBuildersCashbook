// Proves the database permissions and approval rules work, using throwaway test data.
// Needs Node 22+ and a LOCAL Supabase (`npx supabase start`). Never run it on the live
// project: it makes test people and entries.
//
//   $env:SUPABASE_SECRET_KEY="sb_secret_..."; $env:SUPABASE_PUBLISHABLE_KEY="sb_publishable_..."
//   node tools/test-rules.mjs
//
// `npx supabase status` shows both keys. `npx supabase db reset` clears the test data.

import { execFileSync } from "node:child_process";

const URL_ = process.env.SUPABASE_URL || "http://127.0.0.1:54321";
const SECRET = process.env.SUPABASE_SECRET_KEY;
const PUBLISHABLE = process.env.SUPABASE_PUBLISHABLE_KEY;
if (!SECRET || !PUBLISHABLE) {
  console.error("Set SUPABASE_SECRET_KEY and SUPABASE_PUBLISHABLE_KEY first.");
  process.exit(1);
}
if (!/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(URL_)) {
  console.error("This test only runs against a local Supabase.");
  process.exit(1);
}

const PASS = "test-pass-123";
const uuid = () => crypto.randomUUID();
let passed = 0, failed = 0;
const brief = (r) => r.status + " " + JSON.stringify(r.data).slice(0, 300);
function check(name, condition, r) {
  if (condition) { passed++; console.log("PASS  " + name); }
  else { failed++; console.log("FAIL  " + name + (r ? "   -> " + brief(r) : "")); }
}

// who: a login token, "server" (secret key) or null (not logged in)
async function api(method, path, who, body, headers = {}) {
  const isFile = body instanceof Blob;
  const res = await fetch(URL_ + path, {
    method,
    headers: {
      apikey: who === "server" ? SECRET : PUBLISHABLE,
      ...(who && who !== "server" ? { Authorization: "Bearer " + who } : {}),
      ...(body === undefined ? {} : { "Content-Type": isFile ? body.type : "application/json" }),
      ...headers,
    },
    body: body === undefined ? undefined : isFile ? body : JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, data };
}
// For changes, "ok" means a row was really changed: rows a person can't touch are
// skipped silently by the database.
const back = { Prefer: "return=representation" };
async function add(table, who, row) {
  const r = await api("POST", `/rest/v1/${table}`, who, { id: uuid(), ...row }, back);
  return { ...r, row: r.data?.[0] };
}
async function change(table, id, who, values) {
  const r = await api("PATCH", `/rest/v1/${table}?id=eq.${id}`, who, values, back);
  return { ...r, ok: r.ok && r.data.length === 1, row: r.data?.[0] };
}
async function remove(table, id, who) {
  const r = await api("DELETE", `/rest/v1/${table}?id=eq.${id}`, who, undefined, back);
  return { ...r, ok: r.ok && r.data.length === 1 };
}
const list = (table, who, query = "") => api("GET", `/rest/v1/${table}?${query}`, who);
const get = async (table, id, who = "server") => (await list(table, who, "id=eq." + id)).data?.[0];
const history = async (id) => (await list("audit_log", "server", `record_id=eq.${id}&order=id`)).data;
const rpc = (name, who, args) => api("POST", "/rest/v1/rpc/" + name, who, args);
const team = (who, body) => api("POST", "/functions/v1/team", who, body);
const login = (phone, password = PASS) =>
  api("POST", "/auth/v1/token?grant_type=password", null, { email: phone + "@cashbook.invalid", password });
async function must(promise) {
  const r = await promise;
  if (!r.ok) throw new Error("Test set-up failed: " + brief(r));
  return r.row || r.data;
}

const run = String(Date.now()).slice(-7); // fresh phone numbers for every run
const roles = ["admin", "accountant", "manager", "staff"];

// Makes a firm with one person for each role.
async function setUpFirm(name, prefix) {
  const people = { firm: (await must(add("firms", "server", { name }))).id };
  for (const [i, role] of roles.entries()) {
    const id = uuid(), phone = prefix + run + i;
    await must(api("POST", "/auth/v1/admin/users", "server",
      { id, email: phone + "@cashbook.invalid", password: PASS, email_confirm: true }));
    await must(add("users", "server", { id, firm: people.firm, phone, name: "Test " + role, role }));
    const r = await login(phone);
    check(`${name}: ${role} can log in`, r.ok, r);
    people[role] = { id, phone, token: r.data.access_token };
  }
  return people;
}

async function main() {
  const firm = await setUpFirm("Firm One", "90");
  const { admin, accountant, manager, staff } = firm;
  const A = admin.token, AC = accountant.token, M = manager.token, ST = staff.token;
  const siteA = await must(add("projects", A, { name: "Site A", members: [staff.id, manager.id] }));
  const siteB = await must(add("projects", A, { name: "Site B" }));
  const entry = (who, extra = {}) => ({
    project: siteA.id, type: "out", amount_paise: 125050, date: "2026-12-25", note: "TEST entry",
    mode: "Cash", status: "pending", created_by: who.id, ...extra,
  });
  let r;

  // ---- not logged in ----
  const tables = ["users", "projects", "parties", "sources", "materials", "workers", "transactions",
    "change_requests", "bills", "attendance", "stock_moves", "firms", "audit_log"];
  const open = [];
  for (const t of tables) if ((await list(t, null)).ok) open.push(t);
  check("nothing can be read without a login", !open.length, { status: "", data: open });
  r = await add("transactions", null, entry(staff));
  check("nothing can be added without a login", !r.ok, r);
  r = await api("POST", "/auth/v1/signup", null, { email: "9123456789@cashbook.invalid", password: PASS });
  check("strangers can't sign up", !r.ok, r);

  // ---- projects ----
  r = await list("projects", ST);
  check("staff sees only their own project", r.data.length === 1 && r.data[0].id === siteA.id, r);
  r = await list("projects", AC, "id=eq." + siteB.id);
  check("accountant sees every project", r.data.length === 1, r);
  r = await add("projects", ST, { name: "x", members: [staff.id] });
  check("staff can't create projects", !r.ok, r);
  r = await add("projects", M, { name: "x" });
  check("a manager must be on the project they create", !r.ok, r);
  r = await add("projects", M, { name: "Manager's site", members: [manager.id] });
  check("a manager can create a project they're on", r.ok, r);
  r = await rpc("change_project_members", M, { project_id: siteB.id, add_ids: [manager.id], remove_ids: [] });
  check("a manager can't put themselves on a project", !r.data?.length && !(await get("projects", siteB.id)).members.length, r);
  r = await change("projects", siteA.id, M, { name: "hacked" });
  check("a manager can't change a project", !r.ok, r);
  r = await rpc("change_project_members", A, { project_id: siteA.id, add_ids: [accountant.id, staff.id], remove_ids: [manager.id] });
  check("admin adds and removes members in one step", [...(r.data?.[0]?.members || [])].sort().join() === [accountant.id, staff.id].sort().join(), r);
  await must(rpc("change_project_members", A, { project_id: siteA.id, add_ids: [manager.id], remove_ids: [accountant.id] }));
  r = await rpc("change_project_members", A, { project_id: siteA.id, add_ids: [uuid()], remove_ids: [] });
  check("a member has to be a real person", !r.ok, r);

  // ---- adding entries ----
  const t1 = await add("transactions", ST, entry(staff));
  check("staff can add a pending entry in their project", t1.ok, t1);
  for (const type of ["in", "out"]) {
    r = await add("transactions", ST, entry(staff, { type, status: "approved" }));
    check(`staff can't add an approved Cash ${type === "in" ? "In" : "Out"} entry`, !r.ok, r);
  }
  r = await add("transactions", M, entry(manager, { status: "approved" }));
  check("a manager can't add an approved entry either", !r.ok, r);
  r = await add("transactions", ST, entry(staff, { project: siteB.id }));
  check("staff can't add entries to other projects", !r.ok, r);
  r = await add("transactions", ST, entry(admin));
  check("staff can't add an entry as someone else", !r.ok, r);
  r = await add("transactions", ST, entry(staff, { decided_by: admin.id, decided_at: "2020-01-01" }));
  check("a made-up approver is ignored", r.ok && r.row.decided_by === null && r.row.decided_at === null, r);
  r = await add("transactions", ST, entry(staff, { amount_paise: 12.5 }));
  check("amounts must be whole paise", !r.ok, r);
  r = await add("transactions", ST, entry(staff, { amount_paise: 0 }));
  check("amounts must be more than zero", !r.ok, r);
  const tB = await add("transactions", A, entry(admin, { project: siteB.id, status: "approved" }));
  check("admin can add an approved entry anywhere, stamped as theirs", tB.row?.decided_by === admin.id && !!tB.row.decided_at, tB);
  r = await list("transactions", ST, "id=eq." + tB.row.id);
  check("staff can't see entries of other projects", r.ok && !r.data.length, r);

  // ---- approving ----
  const id1 = t1.row.id;
  for (const [who, name] of [[ST, "staff"], [M, "a manager"]]) {
    r = await change("transactions", id1, who, { status: "approved" });
    check(`${name} can't approve`, !r.ok, r);
    r = await remove("transactions", id1, who);
    check(`${name} can't delete an entry`, !r.ok, r);
  }
  r = await change("transactions", id1, AC, { status: "approved", decided_by: admin.id, decided_at: "2020-01-01" });
  check("approving stamps who really approved, and when",
    r.row?.decided_by === accountant.id && Math.abs(Date.now() - Date.parse(r.row.decided_at)) < 300000, r);
  const stampedAt = r.row?.decided_at;
  r = await change("transactions", id1, A, { note: "TEST edited", decided_by: admin.id, created_by: admin.id });
  check("editing keeps who approved it and who made it", r.row?.note === "TEST edited" && r.row.decided_by === accountant.id
    && r.row.decided_at === stampedAt && r.row.created_by === staff.id, r);
  r = await change("transactions", id1, A, { status: "pending" });
  check("moving back to pending clears the approver", r.ok && r.row.decided_by === null, r);

  // ---- audit log ----
  let log = await history(id1);
  check("the audit log has every change", log.map((x) => x.action).join() === "create,update,update,update", { status: "", data: log });
  check("the audit log says who did each one", log.map((x) => x.user).join() === [staff.id, accountant.id, admin.id, admin.id].join());
  check("the audit log has the values before and after", log[2]?.before.note === "TEST entry" && log[2]?.after.note === "TEST edited");
  r = await list("audit_log", ST);
  check("staff can't read the audit log", r.ok && !r.data.length, r);
  r = await list("audit_log", AC);
  check("only the admin can read it, not the accountant", r.ok && !r.data.length, r);
  r = await api("POST", "/rest/v1/audit_log", A, { collection_name: "x", record_id: "x", action: "create" });
  check("not even the admin can write to it", !r.ok, r);
  r = await remove("audit_log", log[0].id, A);
  check("or delete from it", !r.ok, r);

  // ---- change requests ----
  const t2 = (await must(add("transactions", ST, entry(staff))));
  await must(change("transactions", t2.id, AC, { status: "approved" }));
  const ask = (who, extra = {}) => add("change_requests", who.token, {
    transaction: t2.id, action: "edit", proposed: { amount_paise: 99900 }, requested_by: who.id, status: "pending", ...extra,
  });
  for (const [name, proposed] of [["the approval status", { status: "approved" }], ["who made the entry", { created_by: admin.id }],
    ["the bill photo", { bill_photo: "x" }]]) {
    r = await ask(staff, { proposed });
    check(`a request can't change ${name}`, !r.ok, r);
  }
  for (const [name, proposed] of [["impossible amount", { amount_paise: -5 }], ["part of a paisa", { amount_paise: 1.5 }],
    ["unknown vendor", { party: uuid() }], ["empty request", {}], ["missing request", null]]) {
    r = await ask(staff, { proposed });
    check(`refused: ${name}`, !r.ok, r);
  }
  r = await ask(staff, { transaction: tB.row.id });
  check("can't ask to change an entry they can't see", !r.ok, r);
  r = await ask(staff, { status: "approved" });
  check("can't add a request that's already approved", !r.ok, r);

  const c1 = await must(ask(staff));
  check("asking doesn't change the entry", (await get("transactions", t2.id)).amount_paise === 125050);
  check("or leave a trace of the trial run", (await history(t2.id)).length === 2);
  r = await list("change_requests", M);
  check("others don't see the request", r.ok && !r.data.length, r);
  r = await change("change_requests", c1.id, ST, { status: "approved" });
  check("staff can't approve their own request", !r.ok, r);
  r = await change("change_requests", c1.id, AC, { status: "approved", proposed: { amount_paise: 1 }, decided_by: staff.id });
  check("approving a request stamps the approver", r.row?.decided_by === accountant.id, r);
  let now = await get("transactions", t2.id);
  check("it applies exactly what was asked for", now.amount_paise === 99900 && now.note === "TEST entry" && now.status === "approved" && now.created_by === staff.id);
  log = await history(t2.id);
  check("the change is logged under the approver", log.at(-1).user === accountant.id && log.at(-1).before.amount_paise === 125050 && log.at(-1).after.amount_paise === 99900);
  r = await change("change_requests", c1.id, A, { status: "declined" });
  check("a request can't be decided twice", !r.ok, r);

  const c2 = await must(ask(staff, { proposed: { amount_paise: 5 } }));
  const both = await Promise.all([A, AC].map((who, i) => change("change_requests", c2.id, who, { status: i ? "declined" : "approved" })));
  check("two people deciding at the same moment: one wins", both.filter((x) => x.ok).length === 1);
  await must(change("transactions", t2.id, A, { amount_paise: 99900 }));

  // The vendor is deleted between asking and approving.
  const vendor = await must(add("parties", M, { name: "Vendor", type: "Supplier" }));
  const c3 = await must(ask(staff, { proposed: { party: vendor.id, amount_paise: 7 } }));
  await must(remove("parties", vendor.id, A));
  r = await change("change_requests", c3.id, A, { status: "approved" });
  check("if an edit can't be applied, nothing is half-saved", !r.ok && (await get("change_requests", c3.id)).status === "pending"
    && (await get("transactions", t2.id)).amount_paise === 99900, r);
  const c4 = await must(ask(staff, { action: "delete", proposed: null }));
  r = await change("change_requests", c4.id, AC, { status: "approved" });
  check("approving a delete request deletes the entry", r.ok && !(await get("transactions", t2.id)), r);
  log = await history(t2.id);
  check("the deleted entry is kept in the audit log", log.at(-1).action === "delete" && log.at(-1).user === accountant.id);

  // ---- lists, bills, attendance ----
  r = await add("parties", ST, { name: "x", type: "Other" });
  check("staff can't add vendors", !r.ok, r);
  const party = await must(add("parties", M, { name: "Mohan", type: "Supplier" }));
  r = await remove("parties", party.id, M);
  check("a manager can't delete vendors", !r.ok, r);
  const bill = (who, extra = {}) => ({ party: party.id, project: siteA.id, amount_paise: 100, date: "2026-12-25", created_by: who.id, ...extra });
  r = await add("bills", ST, bill(staff));
  check("staff can't add bills", !r.ok, r);
  r = await add("bills", M, bill(manager));
  check("a manager can add a bill in their project", r.ok, r);
  r = await add("bills", M, bill(manager, { project: siteB.id }));
  check("but not in another project", !r.ok, r);
  r = await remove("parties", party.id, A);
  check("a vendor with bills can't be deleted", !r.ok, r);
  r = await remove("projects", siteA.id, A);
  check("a project with entries can't be deleted", !r.ok, r);
  const worker = await must(add("workers", M, { name: "Raju", daily_wage_paise: 80000 }));
  const mark = (who, m) => ({ worker: worker.id, date: "2026-12-25", mark: m, marked_by: who.id });
  r = await add("attendance", ST, mark(staff, "P"));
  check("staff can't mark attendance", !r.ok, r);
  r = await add("attendance", M, mark(admin, "P"));
  check("a manager can't mark as someone else", !r.ok, r);
  await must(add("attendance", M, mark(manager, "P")));
  r = await add("attendance", A, mark(admin, "A"));
  check("one mark per worker per day", !r.ok, r);
  const day = (await list("attendance", "server", `worker=eq.${worker.id}`)).data[0];
  r = await change("attendance", day.id, M, { ot_hours: 2.5, ot_paise: 30000, marked_by: manager.id });
  check("a manager can enter overtime hours and amount", r.ok && r.row.ot_hours === 2.5 && r.row.ot_paise === 30000, r);
  r = await change("attendance", day.id, ST, { ot_paise: 1, marked_by: staff.id });
  check("staff can't enter overtime", !r.ok && (await get("attendance", day.id)).ot_paise === 30000, r);
  r = await change("attendance", day.id, M, { ot_hours: 25, marked_by: manager.id });
  check("overtime can't be over 24 hours", !r.ok, r);
  r = await change("attendance", day.id, M, { ot_paise: -1, marked_by: manager.id });
  check("or a negative amount", !r.ok, r);
  r = await change("attendance", day.id, M, { mark: "A", marked_by: manager.id });
  check("a day with overtime can't become absent", !r.ok, r);
  r = await change("attendance", day.id, M, { mark: "OT", marked_by: manager.id });
  check("the old overtime mark is gone", !r.ok, r);

  // ---- paying a worker ----
  r = await add("transactions", ST, entry(staff, { worker: worker.id }));
  check("staff can ask to pay a worker", r.ok && r.row.status === "pending" && r.row.worker === worker.id, r);
  const wagePayment = r.row;
  r = await add("transactions", A, entry(admin, { worker: worker.id, party: party.id, status: "approved" }));
  check("an entry can't name both a vendor and a worker", !r.ok, r);
  r = await add("change_requests", ST, { transaction: wagePayment.id, action: "edit", requested_by: staff.id, status: "pending", proposed: { worker: null, party: party.id } });
  check("a change request can move a payment from a worker to a vendor", r.ok, r);
  r = await change("change_requests", r.row.id, A, { status: "approved" });
  const moved = await get("transactions", wagePayment.id);
  check("and approving it does that", r.ok && moved.worker === null && moved.party === party.id, r);
  await must(change("transactions", wagePayment.id, A, { worker: worker.id, party: null }));
  r = await remove("workers", worker.id, A);
  check("a worker who has been paid can't be deleted", !r.ok && !!(await get("workers", worker.id)), r);

  // ---- stock ----
  const cement = await must(add("materials", M, { name: "Cement", unit: "bags" }));
  const move = (kind, qty) => ({ material: cement.id, project: siteA.id, kind, qty, date: "2026-12-25", created_by: manager.id });
  const in1 = await must(add("stock_moves", M, move("in", 10.5)));
  r = await add("stock_moves", M, move("out", 11));
  check("can't use more stock than there is", !r.ok && /only 10\.5 bags of Cement/.test(r.data.message), r);
  r = await add("stock_moves", M, move("out", 10.5));
  check("can use exactly what's left", r.ok, r);
  r = await change("stock_moves", in1.id, A, { qty: 5 });
  check("can't shrink a delivery that's been used", !r.ok && (await get("stock_moves", in1.id)).qty === 10.5, r);
  r = await remove("stock_moves", in1.id, A);
  check("can't delete a delivery that's been used", !r.ok && !!(await get("stock_moves", in1.id)), r);
  await must(add("stock_moves", M, move("in", 5)));
  const rush = await Promise.all([1, 2, 3, 4, 5, 6].map(() => add("stock_moves", M, move("out", 5))));
  check("people using the last stock at the same moment can't both succeed", rush.filter((x) => x.ok).length === 1
    && rush.every((x) => x.ok || /Not enough/.test(x.data.message)), { status: "", data: rush.map(brief) });
  r = await remove("materials", cement.id, A);
  check("a material can be deleted with its stock history", r.ok && !(await get("stock_moves", in1.id)), r);
  check("that history is logged", (await history(in1.id)).at(-1).action === "delete");

  // ---- photos ----
  const jpeg = new Blob([new Uint8Array([255, 216, 255, 224, 1, 2, 3])], { type: "image/jpeg" });
  const path = `${staff.id}/${uuid()}.jpg`;
  const file = (method, p, who, body) => api(method, "/storage/v1/object/bills/" + p, who, body);
  r = await file("POST", path, ST, jpeg);
  check("staff can upload a bill photo", r.ok, r);
  r = await file("POST", `${admin.id}/${uuid()}.jpg`, ST, jpeg);
  check("but not into someone else's folder", !r.ok, r);
  r = await file("POST", `${staff.id}/x.html`, ST, new Blob(["<b>"], { type: "text/html" }));
  check("only pictures are accepted", !r.ok, r);
  r = await add("transactions", M, entry(manager, { bill_photo: path }));
  check("nobody can attach someone else's photo to see it", !r.ok, r);
  const t3 = await must(add("transactions", ST, entry(staff, { bill_photo: path })));
  const sign = (who) => api("POST", "/storage/v1/object/sign/bills/" + path, who, { expiresIn: 60 });
  check("people on the project can open it", (await sign(M)).ok && (await sign(ST)).ok && (await sign(AC)).ok);
  await must(rpc("change_project_members", A, { project_id: siteA.id, add_ids: [], remove_ids: [manager.id] }));
  r = await sign(M);
  check("people off the project can't", !r.ok, r);
  r = await sign(null);
  check("strangers can't", !r.ok, r);
  await file("DELETE", path, ST);
  check("a photo in use can't be deleted", (await sign(A)).ok);
  await must(remove("transactions", t3.id, A));
  r = await file("DELETE", path, A);
  check("a leftover photo can be cleaned up", r.ok && !(await sign("server")).ok, r);

  await access(firm, siteA, siteB, { party, worker });

  // ---- people ----
  for (const [name, values] of [["role", { role: "admin" }], ["phone", { phone: "9999999999" }]]) {
    r = await change("users", staff.id, ST, values);
    check(`staff can't change their own ${name}`, !r.ok, r);
  }
  r = await change("users", staff.id, ST, { name: "Renamed" });
  check("staff can change their own name", r.ok, r);
  r = await change("users", manager.id, ST, { name: "hacked" });
  check("staff can't edit someone else", !r.ok, r);
  r = await change("users", manager.id, AC, { role: "admin" });
  check("an accountant can't change roles", !r.ok, r);
  r = await change("firms", firm.firm, ST, { name: "hacked" });
  check("staff can't rename the firm", !r.ok, r);
  r = await change("firms", firm.firm, A, { name: "Firm One Renamed" });
  check("the admin can rename the firm", r.row?.name === "Firm One Renamed", r);
  check("renaming it is logged", (await history(firm.firm)).at(-1).user === admin.id);
  r = await change("firms", firm.firm, A, { active: true });
  check("but can't switch a firm on or off", !r.ok, r);
  r = await add("users", A, { phone: "9111111111", name: "x", role: "staff" });
  check("people can't be added around the team function", !r.ok, r);
  r = await rpc("team_password_was_reset", A, { actor: admin.id, person: staff.id });
  check("its helper functions are closed to everyone else", !r.ok, r);

  const newId = uuid(), newPhone = "91" + run + "0";
  const member = { action: "add", id: newId, name: "New One", phone: newPhone, role: "staff", password: PASS };
  for (const [name, who] of [["staff", ST], ["an accountant", AC], ["a stranger", null]]) {
    r = await team(who, member);
    check(`${name} can't add people`, !r.ok, r);
  }
  r = await team(A, member);
  check("the admin can add people", r.data?.id === newId && (await login(newPhone)).ok, r);
  r = await team(A, member);
  check("sending it twice adds one person", r.ok && r.data.id === newId, r);
  r = await team(A, { ...member, id: uuid() });
  check("a phone number can only be used once", !r.ok && /already uses/.test(r.data.message), r);
  const bad = uuid();
  r = await team(A, { ...member, id: bad, phone: "92" + run + "0", role: "boss" });
  check("a refused person leaves no login behind", !r.ok && !(await login("92" + run + "0")).ok, r);
  r = await team(A, { action: "add", ...member, id: uuid(), phone: "93" + run + "0", password: "short" });
  check("short passwords are refused", !r.ok, r);
  log = await history(newId);
  check("the audit log names the admin who added them", log[0]?.user === admin.id && !/password|encrypted/.test(JSON.stringify(log)));

  r = await team(A, { action: "update", id: newId, phone: "94" + run + "0" });
  check("a changed phone number is the new login", r.data?.phone === "94" + run + "0" && (await login("94" + run + "0")).ok && !(await login(newPhone)).ok, r);
  r = await team(A, { action: "update", id: newId, phone: staff.phone });
  check("it can't be changed to a number in use", !r.ok && (await login("94" + run + "0")).ok, r);

  const second = await twoFirms(firm, siteA, tables);
  await superAdmin(firm, second, tables);

  // ---- ending access ----
  const own = await api("PUT", "/auth/v1/user", ST, { password: "brand-new-pass" });
  check("changing your own password needs the current one", !own.ok, own);
  r = await team(A, { action: "update", id: staff.id, password: "reset-pass-1" });
  const old = await list("projects", ST);
  check("a password reset ends open sessions at once", r.ok && old.ok && !old.data.length, old);
  const fresh = await login(staff.phone, "reset-pass-1");
  check("the new password works, the old one doesn't", fresh.ok && !(await login(staff.phone)).ok, fresh);
  check("the reset is logged under the admin", (await history(staff.id)).at(-1).user === admin.id);
  await must(change("users", staff.id, A, { active: false }));
  const seen = [];
  for (const t of tables) if ((await list(t, fresh.data.access_token)).data?.length) seen.push(t);
  check("a deactivated person sees nothing at all", !seen.length, { status: "", data: seen });
  r = await add("transactions", fresh.data.access_token, entry(staff));
  check("and can't add anything", !r.ok, r);
}

// ---- sections, approval limits ----
async function access({ admin, accountant, manager, staff }, siteA, siteB, { party, worker }) {
  const A = admin.token, AC = accountant.token, M = manager.token, ST = staff.token;
  const set = (who, values) => must(change("users", who.id, A, values));
  const entry = (who, amount, extra = {}) => ({
    project: siteA.id, type: "out", amount_paise: amount, date: "2026-12-26", mode: "Cash",
    status: "pending", created_by: who.id, ...extra,
  });
  const ids = async (table, who) => (await list(table, who, "limit=1000")).data.map((x) => x.id);
  let r;

  await must(rpc("change_project_members", A, { project_id: siteA.id, add_ids: [manager.id, staff.id], remove_ids: [] }));

  // Usual access for each role, and who can change it.
  r = await get("users", staff.id);
  check("new staff start without overview and reports, and need approval",
    r.hidden.join() === "overview,reports" && r.own_limit_paise === 0 && r.approve_limit_paise === 0, { status: "", data: r });
  r = await get("users", accountant.id);
  check("a new accountant sees everything and has no limit", !r.hidden.length && r.own_limit_paise === null && r.approve_limit_paise === null);
  for (const values of [{ hidden: [] }, { own_limit_paise: null }, { approve_limit_paise: 500000 }]) {
    r = await change("users", staff.id, ST, values);
    check(`staff can't change their own ${Object.keys(values)[0]}`, !r.ok, r);
    r = await change("users", staff.id, AC, values);
    check(`and an accountant can't either`, !r.ok, r);
  }
  r = await change("users", staff.id, A, { hidden: ["everything"] });
  check("only real sections can be switched off", !r.ok, r);

  // Overview: other people's entries.
  const theirs = await must(add("transactions", A, entry(admin, 700, { status: "approved", party: party.id })));
  const own = await must(add("transactions", ST, entry(staff, 800)));
  let seen = await ids("transactions", ST);
  check("without the overview, staff see only the entries they added", seen.includes(own.id) && !seen.includes(theirs.id));
  check("and really only those", (await list("transactions", ST)).data.every((x) => x.created_by === staff.id));
  r = await add("change_requests", ST, { transaction: theirs.id, action: "delete", requested_by: staff.id, status: "pending" });
  check("they can't ask to change an entry they can't see", !r.ok, r);
  await set(staff, { hidden: [] });
  check("with it, they see their project's entries", (await ids("transactions", ST)).includes(theirs.id));

  // Sections.
  for (const [section, tables] of [["vendors", ["parties", "bills"]], ["labour", ["workers", "attendance"]], ["materials", ["materials", "stock_moves"]], ["sources", ["sources"]]]) {
    await must(add("sources", A, { name: "S " + section }));
    const material = await must(add("materials", A, { name: "M " + section, unit: "bags" }));
    await must(add("stock_moves", A, { material: material.id, project: siteA.id, kind: "in", qty: 1, date: "2026-12-26", created_by: admin.id }));
    for (const t of tables) check(`${t} can be seen with ${section} on`, (await ids(t, M)).length > 0);
    await set(manager, { hidden: [section] });
    for (const t of tables) check(`${t} can't be seen with ${section} off`, (await ids(t, M)).length === 0);
  }
  r = await add("sources", M, { name: "x" });
  check("or added to", !r.ok, r);
  await set(manager, { hidden: ["vendors", "labour"] });
  r = await add("parties", M, { name: "x", type: "Other" });
  check("a manager without vendors can't add one", !r.ok, r);
  r = await change("workers", worker.id, M, { name: "x" });
  check("or change a worker without labour", !r.ok, r);
  await set(accountant, { hidden: ["labour"] });
  check("sections work for an accountant too", (await ids("workers", AC)).length === 0);
  await set(accountant, { hidden: [] });
  await set(admin, { hidden: ["labour", "vendors"], own_limit_paise: 0, approve_limit_paise: 0 });
  check("the admin can't be locked out", (await ids("workers", A)).length > 0
    && (await add("transactions", A, entry(admin, 99999999, { status: "approved" }))).ok);
  await set(manager, { hidden: [] });

  // Own entries up to 5,000 without approval.
  await set(staff, { own_limit_paise: 500000 });
  r = await add("transactions", ST, entry(staff, 500000, { status: "approved" }));
  check("an own entry at the limit goes straight in, stamped as theirs", r.ok && r.row.decided_by === staff.id, r);
  const straight = r.row;
  r = await add("transactions", ST, entry(staff, 500001, { status: "approved" }));
  check("one paisa more doesn't", !r.ok, r);
  r = await add("transactions", ST, entry(staff, 500001));
  check("but it can wait for approval", r.ok, r);
  const over = r.row;
  r = await change("transactions", over.id, ST, { status: "approved" });
  check("they can't approve it themselves", !r.ok, r);
  r = await change("transactions", over.id, ST, { amount_paise: 100 });
  check("or shrink it first", !r.ok, r);
  r = await change("transactions", straight.id, ST, { amount_paise: 400000 });
  check("they can change their own entry within the limit", r.ok, r);
  r = await change("transactions", straight.id, ST, { amount_paise: 600000 });
  check("but not past it", !r.ok, r);
  r = await change("transactions", straight.id, ST, { project: siteB.id });
  check("or into a project they're not on", !r.ok, r);
  r = await add("transactions", ST, entry(staff, 100, { project: siteB.id, status: "approved" }));
  check("the limit doesn't open other projects", !r.ok, r);
  r = await change("transactions", theirs.id, ST, { note: "x" });
  check("or other people's entries", !r.ok, r);
  r = await change("transactions", over.id, ST, { created_by: admin.id });
  check("an entry can't be passed off as someone else's", !r.ok, r);

  // Approving others up to 5,000.
  await set(manager, { approve_limit_paise: 500000, hidden: ["overview"] });
  check("an approver sees the entries in their projects even without the overview", (await ids("transactions", M)).includes(over.id));
  const small = await must(add("transactions", ST, entry(staff, 500000)));
  r = await change("transactions", small.id, M, { status: "approved" });
  check("someone with a limit can approve up to it", r.ok && r.row.decided_by === manager.id, r);
  r = await change("transactions", over.id, M, { status: "approved" });
  check("not above it", !r.ok, r);
  r = await change("transactions", over.id, M, { status: "rejected" });
  check("and not reject above it", !r.ok, r);
  r = await change("transactions", over.id, M, { status: "approved", amount_paise: 500000 });
  check("not even by lowering the amount", !r.ok, r);
  const mine = await must(add("transactions", M, entry(manager, 100)));
  r = await change("transactions", mine.id, M, { status: "approved" });
  check("nobody approves their own entry through the limit for others", !r.ok, r);
  r = await remove("transactions", mine.id, M);
  check("or deletes it", !r.ok, r);
  const elsewhere = await must(add("transactions", A, entry(admin, 100, { project: siteB.id })));
  r = await change("transactions", elsewhere.id, M, { status: "approved" });
  check("or approves in a project they're not on", !r.ok, r);

  // Change requests.
  const ask = (who, transaction, proposed) => must(add("change_requests", who.token, {
    transaction, action: proposed ? "edit" : "delete", requested_by: who.id, status: "pending", ...(proposed ? { proposed } : {}) }));
  await set(staff, { own_limit_paise: 0 });
  let q = await ask(staff, small.id, { amount_paise: 500001 });
  check("an approver sees the request", (await ids("change_requests", M)).includes(q.id));
  r = await change("change_requests", q.id, M, { status: "approved" });
  check("a request to go above the limit needs someone higher", !r.ok && (await get("transactions", small.id)).amount_paise === 500000, r);
  r = await change("change_requests", q.id, AC, { status: "approved" });
  check("such as the accountant", r.ok && (await get("transactions", small.id)).amount_paise === 500001, r);
  q = await ask(staff, small.id, { amount_paise: 100 });
  r = await change("change_requests", q.id, M, { status: "approved" });
  check("lowering an amount that is above the limit does too", !r.ok, r);
  await must(change("change_requests", q.id, A, { status: "approved" }));
  q = await ask(staff, small.id, { project: siteB.id });
  r = await change("change_requests", q.id, M, { status: "approved" });
  check("a request can't move an entry to a project the approver isn't on", !r.ok, r);
  await must(change("change_requests", q.id, A, { status: "declined" }));
  q = await ask(staff, small.id, { note: "fixed" });
  r = await change("change_requests", q.id, M, { status: "approved" });
  check("a request within the limit is approved", r.ok && (await get("transactions", small.id)).note === "fixed", r);
  q = await ask(manager, mine.id, { note: "x" });
  r = await change("change_requests", q.id, M, { status: "approved" });
  check("nobody approves their own request through it", !r.ok, r);
  q = await ask(staff, mine.id, { note: "x" });
  r = await change("change_requests", q.id, M, { status: "approved" });
  check("or someone else's request about their own entry", !r.ok, r);

  // An accountant with a limit, and the admin above them.
  await set(accountant, { approve_limit_paise: 500000, own_limit_paise: 0 });
  r = await change("transactions", over.id, AC, { status: "approved" });
  check("an accountant can be given a limit", !r.ok, r);
  r = await add("transactions", AC, entry(accountant, 100, { status: "approved" }));
  check("and can be made to ask for approval", !r.ok, r);
  r = await change("transactions", over.id, A, { status: "approved" });
  check("the admin approves what's above", r.ok && r.row.decided_by === admin.id, r);
  const log = await history(accountant.id);
  check("a change of limits is logged", log.at(-1).user === admin.id && log.at(-1).before.approve_limit_paise === null && log.at(-1).after.approve_limit_paise === 500000);

  // Changing the role.
  await set(accountant, { role: "staff" });
  r = await get("users", accountant.id);
  check("a new role starts with that role's usual access", r.own_limit_paise === 0 && r.approve_limit_paise === 0 && r.hidden.length === 2, { status: "", data: r });
  await set(accountant, { role: "accountant" });
  await set(admin, { hidden: [], own_limit_paise: null, approve_limit_paise: null });
  await set(manager, { hidden: [], approve_limit_paise: 0 });
}

// ---- firms can't reach each other ----
async function twoFirms(one, siteOne, tables) {
  const two = await setUpFirm("Firm Two", "80");
  const A1 = one.admin.token, A2 = two.admin.token;
  const day = "2026-12-25";
  let r;

  // One of everything in firm two.
  const project = await must(add("projects", A2, { name: "Two's site", members: [two.staff.id, two.manager.id] }));
  check("a new record gets the firm of the person who made it", project.firm === two.firm);
  const party = await must(add("parties", A2, { name: "Two's vendor", type: "Supplier" }));
  const source = await must(add("sources", A2, { name: "Two's bank" }));
  const material = await must(add("materials", A2, { name: "Two's sand", unit: "bags" }));
  const worker = await must(add("workers", A2, { name: "Two's worker", daily_wage_paise: 100, project: project.id }));
  const entryOf = (who, extra) => ({ project: project.id, type: "out", amount_paise: 100, date: day, status: "pending", created_by: who.id, ...extra });
  const photo = `${two.staff.id}/${uuid()}.jpg`, unused = `${two.staff.id}/${uuid()}.jpg`;
  const jpeg = new Blob([new Uint8Array([255, 216, 255, 224])], { type: "image/jpeg" });
  for (const p of [photo, unused]) await must(api("POST", "/storage/v1/object/bills/" + p, two.staff.token, jpeg));
  const entry = await must(add("transactions", two.staff.token, entryOf(two.staff, { bill_photo: photo, party: party.id, source: source.id })));
  const request = await must(add("change_requests", two.staff.token, { transaction: entry.id, action: "delete", requested_by: two.staff.id, status: "pending" }));
  const bill = await must(add("bills", A2, { party: party.id, project: project.id, amount_paise: 5, date: day, created_by: two.admin.id }));
  const mark = await must(add("attendance", A2, { worker: worker.id, date: day, mark: "P", marked_by: two.admin.id }));
  const move = await must(add("stock_moves", A2, { material: material.id, kind: "in", qty: 5, date: day, created_by: two.admin.id }));

  // Reading: the lists hold only the reader's own firm, for every table and role.
  const mixed = [], empty = [];
  for (const t of tables) {
    for (const [people, role] of roles.flatMap((x) => [[one, x], [two, x]])) {
      const rows = (await list(t, people[role].token)).data;
      if (rows.some((x) => (t === "firms" ? x.id : x.firm) !== people.firm)) mixed.push(`${t} ${role}`);
      if (people === two && role === "admin" && !rows.length) empty.push(t);
    }
  }
  check("nobody sees any record of the other firm", !mixed.length, { status: "", data: mixed });
  check("its own admin sees all of them", !empty.length, { status: "", data: empty });

  // Changing and deleting, by the other firm's admin, who knows the ids.
  const records = { projects: [project, { name: "x" }], parties: [party, { name: "x" }], sources: [source, { name: "x" }],
    materials: [material, { name: "x" }], workers: [worker, { name: "x" }], transactions: [entry, { status: "approved" }],
    change_requests: [request, { status: "approved" }], bills: [bill, { note: "x" }], attendance: [mark, { mark: "A", marked_by: one.admin.id }],
    stock_moves: [move, { note: "x" }], users: [two.staff, { name: "x", active: false }], firms: [{ id: two.firm }, { name: "x" }] };
  const reached = [];
  for (const [t, [row, values]] of Object.entries(records)) {
    if ((await change(t, row.id, A1, values)).ok) reached.push("change " + t);
    if ((await remove(t, row.id, A1)).ok) reached.push("delete " + t);
    if (!(await get(t, row.id))) reached.push("gone " + t);
  }
  check("not even an admin can change or delete them", !reached.length, { status: "", data: reached });

  // Putting records into the other firm, or moving them there.
  r = await add("parties", A1, { name: "x", type: "Other", firm: two.firm });
  check("nothing can be added to another firm", !r.ok, r);
  const own = await must(add("parties", A1, { name: "Mine", type: "Other" }));
  r = await change("parties", own.id, A1, { firm: two.firm });
  check("nothing can be moved to another firm", (await get("parties", own.id)).firm === one.firm, r);
  await change("users", one.admin.id, A1, { firm: two.firm });
  check("an admin can't move themselves to another firm", (await get("users", one.admin.id)).firm === one.firm);

  // Pointing to the other firm's records.
  const mine = (extra) => ({ ...entryOf(one.admin), project: siteOne.id, status: "approved", ...extra });
  for (const [name, extra] of [["project", { project: project.id }], ["vendor", { party: party.id }], ["worker", { worker: worker.id }], ["source", { source: source.id }]]) {
    r = await add("transactions", A1, mine(extra));
    check(`an entry can't use another firm's ${name}`, !r.ok, r);
  }
  r = await add("transactions", "server", { ...mine({ party: party.id }), firm: one.firm });
  check("not even when the server saves it", !r.ok, r);
  r = await add("stock_moves", A1, { material: material.id, kind: "in", qty: 1, date: day, created_by: one.admin.id });
  check("stock can't be added to another firm's material", !r.ok, r);
  r = await add("attendance", A1, { worker: worker.id, date: "2026-12-26", mark: "P", marked_by: one.admin.id });
  check("another firm's worker can't be marked", !r.ok, r);
  r = await add("projects", A1, { name: "x", members: [two.staff.id] });
  check("someone from another firm can't be put on a new project", !r.ok, r);
  r = await rpc("change_project_members", A1, { project_id: siteOne.id, add_ids: [two.staff.id], remove_ids: [] });
  check("or on an existing one", !r.ok && !(await get("projects", siteOne.id)).members.includes(two.staff.id), r);
  r = await rpc("change_project_members", A1, { project_id: project.id, add_ids: [], remove_ids: [two.staff.id] });
  check("another firm's project team can't be changed", (await get("projects", project.id)).members.includes(two.staff.id), r);
  const ownEntry = await must(add("transactions", one.staff.token, { ...mine(), created_by: one.staff.id, status: "pending" }));
  for (const [name, proposed] of [["project", { project: project.id }], ["vendor", { party: party.id }], ["worker", { worker: worker.id }]]) {
    r = await add("change_requests", one.staff.token, { transaction: ownEntry.id, action: "edit", proposed, requested_by: one.staff.id, status: "pending" });
    check(`a change request can't ask for another firm's ${name}`, !r.ok, r);
  }
  r = await add("change_requests", A1, { transaction: entry.id, action: "delete", requested_by: one.admin.id, status: "pending" });
  check("or be about another firm's entry", !r.ok, r);

  // Photos.
  const sign = (p, who) => api("POST", "/storage/v1/object/sign/bills/" + p, who, { expiresIn: 60 });
  check("another firm's bill photo can't be opened", !(await sign(photo, A1)).ok && (await sign(photo, A2)).ok);
  check("nor can one that isn't used yet", !(await sign(unused, A1)).ok);
  await api("DELETE", "/storage/v1/object/bills/" + unused, A1);
  check("or be deleted", (await sign(unused, "server")).ok);
  await api("DELETE", "/storage/v1/object/bills/" + unused, A2);
  check("their own admin can clean it up", !(await sign(unused, "server")).ok);

  // The "team" function has the secret key, so it has to check the firm itself.
  r = await team(A1, { action: "update", id: two.staff.id, password: "taken-over-1" });
  check("an admin can't set a password in another firm", !r.ok && (await login(two.staff.phone)).ok && !(await login(two.staff.phone, "taken-over-1")).ok, r);
  r = await team(A1, { action: "update", id: two.staff.id, phone: "95" + run + "0" });
  check("or change a phone number there", !r.ok && (await get("users", two.staff.id)).phone === two.staff.phone, r);
  r = await team(A1, { action: "add", id: two.staff.id, name: "x", phone: "96" + run + "0", role: "admin", password: PASS });
  check("or take over someone's id", !r.ok && !JSON.stringify(r.data).includes(two.staff.phone), r);
  r = await team(A1, { action: "add", id: uuid(), name: "Mine", phone: "97" + run + "0", role: "staff", password: PASS });
  check("new people join the firm of the admin who adds them", r.data?.firm === one.firm, r);
  for (const [name, args] of [["team_password_was_reset", {}], ["team_set_phone", { new_phone: "9600000000" }]]) {
    r = await rpc(name, "server", { actor: one.admin.id, person: two.staff.id, ...args });
    check(`the database refuses it too (${name})`, !r.ok, r);
  }

  // Switching a firm off.
  await must(change("firms", two.firm, "server", { active: false }));
  const seen = [];
  for (const t of tables) if ((await list(t, A2)).data?.length) seen.push(t);
  check("when a firm is switched off, its people see nothing", !seen.length, { status: "", data: seen });
  r = await team(A2, { action: "add", id: uuid(), name: "x", phone: "98" + run + "0", role: "staff", password: PASS });
  check("and can't add people", !r.ok, r);
  check("the other firm carries on", (await list("projects", A1)).data.length > 0);
  await must(change("firms", two.firm, "server", { active: true }));
  check("switching it back on brings everything back", (await list("transactions", A2)).data.length === 1);
  return two;
}

// ---- the Super Admin, who runs the app for all firms ----
async function superAdmin(one, two, tables) {
  const A1 = one.admin.token, A2 = two.admin.token;
  let r;
  const phone = "70" + run + "0", id = uuid();
  await must(api("POST", "/auth/v1/admin/users", "server", { id, email: phone + "@cashbook.invalid", password: PASS, email_confirm: true }));
  runSql(`select private.make_super_admin('${phone}')`);
  const SU = (await login(phone)).data.access_token;
  const firms = async (who) => (await rpc("list_firms", who, {})).data;

  r = await rpc("i_am_super_admin", SU, {});
  check("a Super Admin is recognised", r.data === true, r);
  r = await rpc("i_am_super_admin", A1, {});
  check("a firm's admin isn't one", r.data === false, r);
  const all = await firms(SU);
  const rowTwo = all.find?.((f) => f.id === two.firm);
  check("they see every firm with its admins", rowTwo?.admins[0].phone === two.admin.phone && all.some((f) => f.id === one.firm), { status: "", data: rowTwo });
  const seen = [];
  for (const t of tables) if ((await list(t, SU)).data?.length) seen.push(t);
  check("but none of the firms' records", !seen.length, { status: "", data: seen });
  r = await add("projects", SU, { name: "x", firm: one.firm });
  check("and can't add any", !r.ok, r);

  for (const [name, who] of [["a firm's admin", A1], ["staff", one.manager.token], ["a stranger", null]]) {
    const tries = [await rpc("list_firms", who, {}), await rpc("change_firm", who, { firm_id: two.firm, new_name: "x", is_active: false }),
      await team(who, { action: "add_firm", firm: uuid(), firmName: "x", id: uuid(), name: "x", phone: "71" + run + "9", password: PASS })];
    check(`${name} can't list, change or add firms`, tries.every((x) => !x.ok), { status: "", data: tries.map(brief) });
  }
  for (const [name, args] of [["team_add_firm", { new_firm: uuid(), firm_name: "x", person: uuid(), admin_name: "x", admin_phone: "7000000000" }],
    ["team_check", { person: one.staff.id }]]) {
    r = await rpc(name, SU, { actor: id, ...args });
    check(`${name} is only for the server`, !r.ok, r);
  }

  const firm = uuid(), boss = uuid(), bossPhone = "71" + run + "0";
  const request = { action: "add_firm", firm, firmName: "Firm Three", id: boss, name: "Boss", phone: bossPhone, password: PASS };
  r = await team(SU, request);
  const B = (await login(bossPhone)).data.access_token;
  check("a Super Admin adds a firm and its admin", r.ok && (await list("firms", B)).data[0]?.name === "Firm Three" && (await rpc("i_am_admin", B, {})).data === true, r);
  r = await team(SU, request);
  check("sending it twice adds one firm", r.ok && (await firms(SU)).filter((f) => f.name === "Firm Three").length === 1, r);
  r = await team(SU, { ...request, firm: uuid(), id: uuid(), firmName: "Firm Four" });
  check("a phone number in use is refused, and no firm is left behind", !r.ok && /already uses/.test(r.data.message) && !(await firms(SU)).some((f) => f.name === "Firm Four"), r);
  r = await team(SU, { ...request, firm: uuid(), id: uuid(), phone: "72" + run + "0", firmName: " " });
  check("a firm needs a name, and no login is left behind", !r.ok && !(await login("72" + run + "0")).ok, r);
  r = await team(B, { action: "add", id: uuid(), name: "Worker", phone: "73" + run + "0", role: "staff", password: PASS });
  check("the new admin can add their own people", r.data?.firm === firm, r);
  r = await team(SU, { action: "add", id: uuid(), name: "x", phone: "74" + run + "0", role: "admin", password: PASS });
  check("a Super Admin can't add people inside a firm", !r.ok, r);

  r = await rpc("change_firm", SU, { firm_id: firm, new_name: "Firm 3", is_active: false });
  check("they can rename a firm and switch it off", r.ok && (await firms(SU)).find((f) => f.id === firm).name === "Firm 3" && !(await list("projects", B)).data.length && !(await list("firms", B)).data.length, r);
  await must(rpc("change_firm", SU, { firm_id: firm, new_name: "Firm 3", is_active: true }).then((x) => ({ ...x, data: true })));
  const log = (await list("audit_log", B, `record_id=eq.${firm}&order=id`)).data;
  check("the firm's log shows it, without naming anyone from outside", log.length === 3 && log.every((x) => x.user === null), { status: "", data: log });

  r = await team(SU, { action: "update", id: boss, password: "new-pass-123" });
  check("they can set a new password for a firm's admin", r.ok && (await login(bossPhone, "new-pass-123")).ok && !(await login(bossPhone)).ok, r);
  check("which ends the admin's open sessions", !(await list("firms", B)).data.length);
  r = await team(SU, { action: "update", id: boss, phone: "75" + run + "0" });
  check("and change their phone number", r.data?.phone === "75" + run + "0" && (await login("75" + run + "0", "new-pass-123")).ok, r);
  r = await team(SU, { action: "update", id: one.manager.id, password: "new-pass-123" });
  check("but not for the rest of the team", !r.ok && (await login(one.manager.phone)).ok, r);

  // Someone who runs the app and also has their own firm.
  const both = uuid(), bothPhone = "76" + run + "0";
  await must(team(A2, { action: "add", id: both, name: "Both", phone: bothPhone, role: "admin", password: PASS }));
  runSql(`select private.make_super_admin('${bothPhone}')`);
  const BO = (await login(bothPhone)).data.access_token;
  check("one login can be both", (await firms(BO)).length >= 3 && (await list("projects", BO)).data.every((x) => x.firm === two.firm) && (await list("projects", BO)).data.length === 1);
  for (const [name, who] of [["another admin in their firm", A2], ["another Super Admin", SU]]) {
    r = await team(who, { action: "update", id: both, password: "taken-over-1", phone: "77" + run + "0" });
    check(`${name} can't take over a Super Admin's login`, !r.ok && (await login(bothPhone)).ok && !(await login(bothPhone, "taken-over-1")).ok, r);
  }
  r = await rpc("change_firm", BO, { firm_id: one.firm, new_name: "Firm One", is_active: true });
  check("their work on other firms can be logged too", r.ok, r);
  await must(api("POST", "/auth/v1/logout?scope=global", SU).then((x) => ({ ...x, data: true })));
  check("a logged-out Super Admin session stops working", !(await rpc("list_firms", SU, {})).ok);
}

// Super Admins can only be made inside the database, so this needs its container.
function runSql(sql) {
  const name = process.env.SUPABASE_DB_CONTAINER || "supabase_db_rk-cashbook";
  execFileSync("docker", ["exec", name, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-qAtc", sql]);
}

try {
  await main();
} catch (e) {
  failed++;
  console.error("\nSTOPPED: " + e.message);
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
