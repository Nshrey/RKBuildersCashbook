// Proves the PocketBase permission rules work, using throwaway test users.
// Needs Node 18+ (no npm install). Run it against your LOCAL PocketBase only:
//
//   set PB_ADMIN_EMAIL=you@example.com
//   set PB_ADMIN_PASSWORD=YourSuperuserPassword
//   node tools/test-rules.mjs
//
// (PowerShell: $env:PB_ADMIN_EMAIL="you@example.com"; $env:PB_ADMIN_PASSWORD="...")
// It creates test users/projects/entries, runs the checks, then deletes everything it made.

const PB = process.env.PB_URL || "http://127.0.0.1:8090";
const EMAIL = process.env.PB_ADMIN_EMAIL;
const PASSWORD = process.env.PB_ADMIN_PASSWORD;
if (!EMAIL || !PASSWORD) {
  console.error("Set PB_ADMIN_EMAIL and PB_ADMIN_PASSWORD (your PocketBase superuser) first.");
  process.exit(1);
}

const TEST_PASS = "test-pass-123";
const made = []; // [collection, id] to clean up, newest first
let passed = 0, failed = 0;

async function api(method, path, token, body) {
  const res = await fetch(PB + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  return { ok: res.ok, status: res.status, data };
}

function check(name, condition, detail = "") {
  if (condition) { passed++; console.log("PASS  " + name); }
  else { failed++; console.log("FAIL  " + name + (detail ? "   -> " + detail : "")); }
}

const brief = (r) => r.status + " " + JSON.stringify(r.data).slice(0, 200);

async function create(collection, token, body, track = true) {
  const r = await api("POST", `/api/collections/${collection}/records`, token, body);
  if (r.ok && track) made.unshift([collection, r.data.id]);
  return r;
}

async function main() {
  // ---- superuser login ----
  const su = await api("POST", "/api/collections/_superusers/auth-with-password", null,
    { identity: EMAIL, password: PASSWORD });
  if (!su.ok) throw new Error("Superuser login failed: " + brief(su));
  const S = su.data.token;

  // ---- test users, one per role (phones in a 900000000x test range) ----
  const people = {};
  const roles = ["admin", "accountant", "manager", "staff"];
  for (let i = 0; i < roles.length; i++) {
    const role = roles[i];
    const phone = "900000000" + (i + 1);
    // remove leftovers from an earlier interrupted run
    const old = await api("GET", `/api/collections/users/records?filter=${encodeURIComponent(`phone="${phone}"`)}`, S);
    for (const u of old.data?.items || []) await api("DELETE", `/api/collections/users/records/${u.id}`, S);

    const r = await create("users", S, {
      phone, name: "Test " + role, role, active: true,
      password: TEST_PASS, passwordConfirm: TEST_PASS,
    });
    if (!r.ok) throw new Error(`Could not create test ${role}: ` + brief(r));
    people[role] = { id: r.data.id, phone };
  }

  // ---- log each one in with phone + password ----
  for (const role of roles) {
    const r = await api("POST", "/api/collections/users/auth-with-password", null,
      { identity: people[role].phone, password: TEST_PASS });
    check(`${role} can log in with phone + password`, r.ok, brief(r));
    people[role].token = r.data?.token;
  }
  const A = people.admin.token, AC = people.accountant.token, M = people.manager.token, ST = people.staff.token;

  // ---- projects: staff is a member of Site A only ----
  const siteA = await create("projects", S, { name: "TEST Site A", kind: "site", status: "active", members: [people.staff.id, people.manager.id] });
  const siteB = await create("projects", S, { name: "TEST Site B", kind: "site", status: "active", members: [] });
  if (!siteA.ok || !siteB.ok) throw new Error("Could not create test projects: " + brief(siteA) + " / " + brief(siteB));
  const pA = siteA.data.id, pB = siteB.data.id;

  const tx = (project, user, extra = {}) => ({
    project, type: "out", amount_paise: 125050, date: "2026-12-25 00:00:00.000Z",
    note: "TEST entry", mode: "Cash", status: "pending", created_by: user, ...extra,
  });

  // ---- visibility ----
  const staffProjects = await api("GET", "/api/collections/projects/records?perPage=200", ST);
  const ids = (staffProjects.data?.items || []).map((p) => p.id);
  check("staff sees their assigned project", ids.includes(pA), brief(staffProjects));
  check("staff can't see a project they're not on", !ids.includes(pB));

  const acctProjects = await api("GET", "/api/collections/projects/records?perPage=200", AC);
  check("accountant sees all projects", (acctProjects.data?.items || []).some((p) => p.id === pB));

  // ---- staff adding entries ----
  const good = await create("transactions", ST, tx(pA, people.staff.id));
  check("staff can add a PENDING entry in their project", good.ok, brief(good));

  const cashIn = await create("transactions", ST, tx(pA, people.staff.id, { type: "in", status: "approved" }));
  check("staff can't add an APPROVED Cash In entry", !cashIn.ok, brief(cashIn));

  const approvedOut = await create("transactions", ST, tx(pA, people.staff.id, { status: "approved" }));
  check("staff can't add an APPROVED Cash Out entry", !approvedOut.ok, brief(approvedOut));

  const otherSite = await create("transactions", ST, tx(pB, people.staff.id));
  check("staff can't add entries in a project they're not on", !otherSite.ok, brief(otherSite));

  const spoof = await create("transactions", ST, tx(pA, people.admin.id));
  check("staff can't add an entry pretending to be someone else", !spoof.ok, brief(spoof));

  const selfDecided = await create("transactions", ST, tx(pA, people.staff.id, { decided_by: people.staff.id }));
  check("staff can't fill in 'decided_by' themselves", !selfDecided.ok, brief(selfDecided));

  const badAmount = await create("transactions", ST, tx(pA, people.staff.id, { amount_paise: 12.5 }));
  check("amounts must be whole paise", !badAmount.ok, brief(badAmount));

  // ---- staff can't see Site B's entries ----
  const bEntry = await create("transactions", A, tx(pB, people.admin.id, { status: "approved" }));
  check("admin can add an APPROVED entry anywhere", bEntry.ok, brief(bEntry));
  const staffTx = await api("GET", "/api/collections/transactions/records?perPage=200", ST);
  check("staff can't see entries of other projects",
    !(staffTx.data?.items || []).some((t) => t.id === bEntry.data?.id), brief(staffTx));

  // ---- approvals ----
  if (good.ok) {
    const staffEdit = await api("PATCH", `/api/collections/transactions/records/${good.data.id}`, ST, { amount_paise: 1 });
    check("staff can't edit an entry directly", !staffEdit.ok, brief(staffEdit));

    const mgrApprove = await api("PATCH", `/api/collections/transactions/records/${good.data.id}`, M, { status: "approved" });
    check("manager can't approve", !mgrApprove.ok, brief(mgrApprove));

    const approve = await api("PATCH", `/api/collections/transactions/records/${good.data.id}`, AC,
      { status: "approved", decided_by: people.accountant.id });
    check("accountant can approve", approve.ok, brief(approve));

    const editApproved = await api("PATCH", `/api/collections/transactions/records/${good.data.id}`, A, { note: "TEST edited" });
    check("admin can edit an approved entry directly", editApproved.ok, brief(editApproved));

    const cr = await create("change_requests", ST, {
      transaction: good.data.id, action: "edit", proposed: { amount_paise: 99900 },
      requested_by: people.staff.id, status: "pending",
    });
    check("staff can request a change instead", cr.ok, brief(cr));

    const crSelfApprove = cr.ok && await api("PATCH", `/api/collections/change_requests/records/${cr.data.id}`, ST, { status: "approved" });
    check("staff can't approve their own change request", cr.ok && !crSelfApprove.ok, crSelfApprove ? brief(crSelfApprove) : "");
  }

  // ---- roles and accounts ----
  const promote = await api("PATCH", `/api/collections/users/records/${people.staff.id}`, ST, { role: "admin" });
  check("staff can't make themselves admin", !promote.ok, brief(promote));

  const rename = await api("PATCH", `/api/collections/users/records/${people.staff.id}`, ST, { name: "Test staff renamed" });
  check("staff can change their own name", rename.ok, brief(rename));

  const editOther = await api("PATCH", `/api/collections/users/records/${people.manager.id}`, ST, { name: "hacked" });
  check("staff can't edit someone else", !editOther.ok, brief(editOther));

  const signup = await create("users", null, { phone: "9000000099", name: "Stranger", role: "admin", active: true, password: TEST_PASS, passwordConfirm: TEST_PASS });
  check("strangers can't sign up", !signup.ok, brief(signup));

  // ---- projects by role ----
  const staffProject = await create("projects", ST, { name: "TEST staff project", kind: "site", status: "active", members: [people.staff.id] });
  check("staff can't create projects", !staffProject.ok, brief(staffProject));

  const mgrNoSelf = await create("projects", M, { name: "TEST mgr no self", kind: "site", status: "active", members: [] });
  check("manager must include themselves in a new project", !mgrNoSelf.ok, brief(mgrNoSelf));

  const mgrSelf = await create("projects", M, { name: "TEST mgr project", kind: "site", status: "active", members: [people.manager.id] });
  check("manager can create a project they're on", mgrSelf.ok, brief(mgrSelf));

  // ---- audit log and settings ----
  const auditStaff = await api("GET", "/api/collections/audit_log/records", ST);
  check("staff can't read the audit log", !auditStaff.ok || (auditStaff.data?.items || []).length === 0, brief(auditStaff));

  const auditWrite = await create("audit_log", A, { collection_name: "x", record_id: "x", action: "create" });
  check("nobody (not even admin) can write the audit log via the API", !auditWrite.ok, brief(auditWrite));

  const settingsList = await api("GET", "/api/collections/settings/records", ST);
  const settingsId = settingsList.data?.items?.[0]?.id;
  check("settings record exists and is readable", !!settingsId, brief(settingsList));
  if (settingsId) {
    const staffSettings = await api("PATCH", `/api/collections/settings/records/${settingsId}`, ST, { business_name: "hacked" });
    check("staff can't change settings", !staffSettings.ok, brief(staffSettings));
  }

  // ---- deactivated people ----
  await api("PATCH", `/api/collections/users/records/${people.staff.id}`, S, { active: false });
  const deactivated = await api("POST", "/api/collections/users/auth-with-password", null,
    { identity: people.staff.phone, password: TEST_PASS });
  check("deactivated people can't log in", !deactivated.ok, brief(deactivated));
  const oldToken = await api("GET", "/api/collections/projects/records", ST);
  check("a deactivated person's old session sees nothing", !oldToken.ok || (oldToken.data?.items || []).length === 0, brief(oldToken));

  return S;
}

let S = null;
try {
  S = await main();
} catch (e) {
  failed++;
  console.error("\nSTOPPED: " + e.message);
} finally {
  // Clean up everything this run created (superuser bypasses the rules).
  if (!S) {
    const su = await api("POST", "/api/collections/_superusers/auth-with-password", null, { identity: EMAIL, password: PASSWORD });
    S = su.data?.token;
  }
  if (S) {
    const extra = await api("GET", `/api/collections/projects/records?filter=${encodeURIComponent('name~"TEST "')}&perPage=200`, S);
    for (const p of extra.data?.items || []) if (!made.some(([, id]) => id === p.id)) made.unshift(["projects", p.id]);
    const order = ["change_requests", "transactions", "projects", "users"];
    made.sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));
    for (const [collection, id] of made) await api("DELETE", `/api/collections/${collection}/records/${id}`, S);
    // The server hooks log everything above, so remove this run's audit log rows too.
    for (const [, id] of made) {
      const rows = await api("GET", `/api/collections/audit_log/records?perPage=200&filter=${encodeURIComponent(`record_id="${id}"`)}`, S);
      for (const row of rows.data?.items || []) await api("DELETE", `/api/collections/audit_log/records/${row.id}`, S);
    }
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
