// Proves the database permissions and approval rules work, using throwaway test data.
// Needs Node 22+ and a LOCAL Supabase (`npx supabase start`). Never run it on the live
// project: it makes test people and entries.
//
//   $env:SUPABASE_SECRET_KEY="sb_secret_..."; $env:SUPABASE_PUBLISHABLE_KEY="sb_publishable_..."
//   node tools/test-rules.mjs
//
// `npx supabase status` shows both keys. `npx supabase db reset` clears the test data.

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

const people = {};
const run = String(Date.now()).slice(-7); // fresh phone numbers for every run
const roles = ["admin", "accountant", "manager", "staff"];

async function setUp() {
  for (const [i, role] of roles.entries()) {
    const id = uuid(), phone = "90" + run + i;
    await must(api("POST", "/auth/v1/admin/users", "server",
      { id, email: phone + "@cashbook.invalid", password: PASS, email_confirm: true }));
    await must(add("users", "server", { id, phone, name: "Test " + role, role }));
    const r = await login(phone);
    check(`${role} can log in`, r.ok, r);
    people[role] = { id, phone, token: r.data.access_token };
  }
}

async function main() {
  await setUp();
  const { admin, accountant, manager, staff } = people;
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
    "change_requests", "bills", "attendance", "stock_moves", "settings", "audit_log"];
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
  r = await change("settings", 1, ST, { business_name: "hacked" });
  check("staff can't change settings", !r.ok, r);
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

try {
  await main();
} catch (e) {
  failed++;
  console.error("\nSTOPPED: " + e.message);
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
