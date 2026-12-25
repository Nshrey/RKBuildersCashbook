// Proves the PocketBase server hooks work (server/pb_hooks), using throwaway test data.
// Needs Node 18+. Run it against your LOCAL PocketBase only, the same way as test-rules.mjs:
//
//   $env:PB_ADMIN_EMAIL="you@example.com"; $env:PB_ADMIN_PASSWORD="..."
//   node tools/test-hooks.mjs
//
// It deletes everything it made afterwards, including its own audit log rows.

const PB = process.env.PB_URL || "http://127.0.0.1:8090";
const EMAIL = process.env.PB_ADMIN_EMAIL;
const PASSWORD = process.env.PB_ADMIN_PASSWORD;
if (!EMAIL || !PASSWORD) {
  console.error("Set PB_ADMIN_EMAIL and PB_ADMIN_PASSWORD (your PocketBase superuser) first.");
  process.exit(1);
}

const TEST_PASS = "test-pass-123";
const made = []; // [collection, id]
let passed = 0, failed = 0, S = null;

async function api(method, path, token, body) {
  const res = await fetch(PB + "/api/collections/" + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  return { ok: res.ok, status: res.status, data };
}
const brief = (r) => r.status + " " + JSON.stringify(r.data).slice(0, 300);

function check(name, condition, r) {
  if (condition) { passed++; console.log("PASS  " + name); }
  else { failed++; console.log("FAIL  " + name + (r ? "   -> " + brief(r) : "")); }
}

async function create(collection, token, body) {
  const r = await api("POST", `${collection}/records`, token, body);
  if (r.ok) made.push([collection, r.data.id]);
  return r;
}
async function mustCreate(collection, token, body) {
  const r = await create(collection, token, body);
  if (!r.ok) throw new Error(`Could not create ${collection}: ` + brief(r));
  return r.data;
}
const update = (collection, id, token, body) => api("PATCH", `${collection}/records/${id}`, token, body);
const remove = (collection, id, token) => api("DELETE", `${collection}/records/${id}`, token);
const get = (collection, id, token = S) => api("GET", `${collection}/records/${id}`, token);
async function auditRows(id) {
  const q = new URLSearchParams({ filter: `record_id="${id}"`, sort: "@rowid", perPage: "100" });
  return (await api("GET", "audit_log/records?" + q, S)).data?.items || [];
}

async function main() {
  const people = {};
  for (const [i, role] of ["admin", "accountant", "manager", "staff"].entries()) {
    const phone = "900000001" + (i + 1);
    const u = await mustCreate("users", S, { phone, name: "Test " + role, role, active: true, password: TEST_PASS, passwordConfirm: TEST_PASS });
    const login = await api("POST", "users/auth-with-password", null, { identity: phone, password: TEST_PASS });
    if (!login.ok) throw new Error(`Test ${role} could not log in: ` + brief(login));
    people[role] = { id: u.id, token: login.data.token };
  }
  const { admin, accountant, manager, staff } = people;
  const site = await mustCreate("projects", S, { name: "TEST hooks site", kind: "site", status: "active", members: [manager.id, staff.id] });

  const entry = (who, extra = {}) => ({
    project: site.id, type: "out", amount_paise: 125050, date: "2026-12-25 00:00:00.000Z",
    note: "TEST entry", mode: "Cash", status: "pending", created_by: who.id, ...extra,
  });
  const request = (tx, extra = {}) => ({
    transaction: tx.id, action: "edit", proposed: { amount_paise: 99900 }, requested_by: staff.id, status: "pending", ...extra,
  });

  // ---- approval stamps ----
  const t1 = await mustCreate("transactions", staff.token, entry(staff));
  check("a pending entry has no approver", t1.decided_by === "" && t1.decided_at === "");

  let r = await update("transactions", t1.id, accountant.token, { status: "approved", decided_by: admin.id, decided_at: "2020-01-01 00:00:00.000Z" });
  check("approving stamps the person who really approved", r.data?.decided_by === accountant.id, r);
  check("approving stamps the real time", Math.abs(Date.now() - Date.parse(r.data?.decided_at)) < 5 * 60 * 1000, r);
  const stampedAt = r.data?.decided_at;

  r = await update("transactions", t1.id, admin.token, { note: "TEST edited", decided_by: admin.id });
  check("editing an approved entry keeps the original approver", r.data?.note === "TEST edited" && r.data?.decided_by === accountant.id && r.data?.decided_at === stampedAt, r);

  r = await update("transactions", t1.id, admin.token, { status: "pending" });
  check("moving an entry back to pending clears the approver", r.data?.decided_by === "" && r.data?.decided_at === "", r);

  r = await create("transactions", admin.token, entry(admin, { status: "approved" }));
  check("an entry added as approved is stamped too", r.data?.decided_by === admin.id && !!r.data?.decided_at, r);

  // ---- audit log ----
  let log = await auditRows(t1.id);
  check("the audit log has the create and all three updates", log.map((x) => x.action).join() === "create,update,update,update", { status: "", data: log });
  check("the audit log says who did each one", log.map((x) => x.user).join() === [staff.id, accountant.id, admin.id, admin.id].join(), { status: "", data: log });
  check("the audit log has the values before and after", log[2]?.before?.note === "TEST entry" && log[2]?.after?.note === "TEST edited");

  r = await update("transactions", t1.id, staff.token, { note: "no" });
  check("a refused edit is not logged", !r.ok && (await auditRows(t1.id)).length === 4, r);

  await update("users", staff.id, admin.token, { name: "Test staff 2" });
  log = await auditRows(staff.id);
  check("changes to people are logged without password data", log.length >= 2 && !/password|tokenKey|\$2[aby]\$/.test(JSON.stringify(log)), { status: "", data: log });

  // ---- change requests ----
  const t2 = await mustCreate("transactions", staff.token, entry(staff));
  await update("transactions", t2.id, accountant.token, { status: "approved" });

  r = await create("change_requests", staff.token, request(t2, { proposed: { status: "approved" } }));
  check("a request can't change the approval status", !r.ok, r);
  r = await create("change_requests", staff.token, request(t2, { proposed: { created_by: admin.id } }));
  check("a request can't change who made the entry", !r.ok, r);
  r = await create("change_requests", staff.token, request(t2, { proposed: { amount_paise: -5 } }));
  check("a request with an impossible amount is refused", !r.ok, r);
  r = await create("change_requests", staff.token, request(t2, { proposed: {} }));
  check("an empty edit request is refused", !r.ok, r);

  const c1 = await mustCreate("change_requests", staff.token, request(t2));
  check("asking doesn't change the entry yet", (await get("transactions", t2.id)).data?.amount_paise === 125050);

  r = await update("change_requests", c1.id, accountant.token, { status: "approved", proposed: { amount_paise: 1 }, decided_by: staff.id });
  check("approving a request works and stamps the approver", r.ok && r.data.decided_by === accountant.id && !!r.data.decided_at, r);
  let after = await get("transactions", t2.id);
  check("approving applies exactly what was asked for", after.data?.amount_paise === 99900, after);
  check("the entry's other values are untouched", after.data?.note === "TEST entry" && after.data?.status === "approved" && after.data?.created_by === staff.id, after);
  log = await auditRows(t2.id);
  check("the applied change is in the audit log under the approver", log.at(-1)?.user === accountant.id && log.at(-1)?.before?.amount_paise === 125050 && log.at(-1)?.after?.amount_paise === 99900);

  r = await update("change_requests", c1.id, admin.token, { status: "declined" });
  check("a request can't be decided twice", !r.ok, r);

  const c2 = await mustCreate("change_requests", staff.token, request(t2, { proposed: { amount_paise: 5 } }));
  r = await update("change_requests", c2.id, admin.token, { status: "declined" });
  after = await get("transactions", t2.id);
  check("declining changes nothing", r.ok && after.data?.amount_paise === 99900, r);

  // The party is deleted between asking and approving, so the edit can no longer be saved.
  const party = await mustCreate("parties", manager.token, { name: "TEST vendor", type: "Supplier" });
  const c3 = await mustCreate("change_requests", staff.token, request(t2, { proposed: { party: party.id, amount_paise: 7 } }));
  await remove("parties", party.id, admin.token);
  r = await update("change_requests", c3.id, admin.token, { status: "approved" });
  const c3Now = await get("change_requests", c3.id);
  after = await get("transactions", t2.id);
  check("if the edit can't be applied, nothing is half-saved", !r.ok && c3Now.data?.status === "pending" && after.data?.amount_paise === 99900, r);

  const c4 = await mustCreate("change_requests", staff.token, request(t2, { action: "delete", proposed: null }));
  r = await update("change_requests", c4.id, accountant.token, { status: "approved" });
  after = await get("transactions", t2.id);
  check("approving a delete request deletes the entry", r.ok && after.status === 404, r);
  log = await auditRows(t2.id);
  check("the deleted entry is kept in the audit log", log.at(-1)?.action === "delete" && log.at(-1)?.user === accountant.id && log.at(-1)?.before?.amount_paise === 99900);

  // ---- stock ----
  const cement = await mustCreate("materials", manager.token, { name: "TEST cement", unit: "bags" });
  const move = (kind, qty) => ({ material: cement.id, project: site.id, kind, qty, date: "2026-12-25 00:00:00.000Z", created_by: manager.id });
  const in1 = await mustCreate("stock_moves", manager.token, move("in", 10.5));
  r = await create("stock_moves", manager.token, move("out", 11));
  check("can't use more stock than there is", r.status === 400 && /only 10\.5 bags/i.test(r.data?.message), r);
  const out1 = await create("stock_moves", manager.token, move("out", 10.5));
  check("can use exactly what's left", out1.ok, out1);
  r = await update("stock_moves", in1.id, admin.token, { qty: 5 });
  check("can't shrink a delivery that's already been used", !r.ok && (await get("stock_moves", in1.id)).data?.qty === 10.5, r);
  r = await remove("stock_moves", in1.id, admin.token);
  check("can't delete a delivery that's already been used", !r.ok && (await get("stock_moves", in1.id)).ok, r);
  const race = await mustCreate("stock_moves", manager.token, move("in", 5));
  const both = await Promise.all([1, 2, 3, 4].map(() => create("stock_moves", manager.token, move("out", 5))));
  check("people using the last stock at the same moment can't both succeed", both.filter((x) => x.ok).length === 1);
  r = await remove("materials", cement.id, admin.token);
  check("a material can still be deleted with its stock history", r.ok && (await get("stock_moves", race.id)).status === 404, r);
  log = await auditRows(in1.id);
  check("stock history deleted along with it is logged", log.at(-1)?.action === "delete" && log.at(-1)?.user === admin.id);
}

async function cleanUp() {
  const order = ["change_requests", "transactions", "stock_moves", "materials", "parties", "projects", "users"];
  made.sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));
  for (const [collection, id] of made) await remove(collection, id, S);
  for (const [, id] of made) for (const row of await auditRows(id)) await remove("audit_log", row.id, S);
}

try {
  const su = await api("POST", "_superusers/auth-with-password", null, { identity: EMAIL, password: PASSWORD });
  if (!su.ok) throw new Error("Superuser login failed: " + brief(su));
  S = su.data.token;
  await main();
} catch (e) {
  failed++;
  console.error("\nSTOPPED: " + e.message);
} finally {
  if (S) await cleanUp();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exitCode = failed ? 1 : 0;
}
