// Offline regression check for the refactor: npm run build && node tools/test-structure.cjs
// Optional: node tools/test-structure.cjs path/to/original-app.js compares the old
// and new markup, ledger results and mocked save calls. No network or browser required.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const classic = [...read("dist/index.html").matchAll(/<script\s+src="(js\/[^"]+\.js)"\s*><\/script>/g)].map(m => m[1]);
assert.ok(classic.length > 5, "Missing refactored scripts");
assert.equal(new Set(classic).size, classic.length, "A script is loaded twice");
assert.equal(classic.at(-1), "js/session.js", "Session must start after app/features");
for (const file of classic) {
  assert.equal(read("dist/" + file), read("src/" + file), file + " missing/stale in build");
}
const scripts = classic.filter(file => !["js/vendor/supabase.umd.js", "js/config.js", "js/storage.js"].includes(file));
const refactor = scripts.map(file => [file, read("dist/" + file)]);
const date = new Date().toISOString().slice(0, 10);
const firmList = [{ id: "firm1", name: "Demo Firm", active: true, people: 4, projects: 2, created: date, admins: [{ id: "admin", name: "Demo Admin", phone: "0000000000" }] }];

function fixture(role) {
  const pureSuper = role === "super";
  const base = {
    bizName: pureSuper ? "" : "Demo Firm", superAdmin: pureSuper || role === "admin",
    firms: pureSuper || role === "admin" ? firmList : [], accounts: [], sources: [], parties: [],
    team: [], tx: [], rejected: [], reqs: [], bills: [], labour: [], att: {}, mats: [], mm: [],
  };
  if (pureSuper) return base;
  const entry = (id, acc, type, amt, note, status = "ok") => ({
    id, acc, type, amt, note, status, date, time: "10:30", photo: "", cat: "Petty cash", mode: "Cash", party: "", src: "source1", by: "Demo Staff",
  });
  Object.assign(base, {
    accounts: [{ id: "p1", name: "River Project", kind: "site" }, { id: "p2", name: "Hill Project", kind: "site" }],
    sources: [{ id: "source1", name: "Bank" }],
    parties: [{ id: "vendor1", name: "Test Supplier", type: "Supplier" }],
    team: ["admin", "accountant", "manager", "staff"].map((r, i) => ({ id: r, role: r, name: "Demo " + r, phone: "000000000" + i, active: true, projectIds: i >= 2 ? ["p1"] : undefined })),
    tx: [entry("t1", "p1", "in", 20000, "Client advance"), entry("t2", "p1", "out", 50000, "Material"), entry("t3", "p1", "out", 1500, "Pending delivery", "pending"), entry("t4", "p2", "in", 1234, "Hill receipt")],
    reqs: [{ id: "rq", tx: "t2", action: "edit", data: { amt: 45000 }, who: "Demo Staff", date }],
    rejected: [{ ...entry("rejected", "p1", "out", 500, "Rejected entry", "rejected"), decidedAt: date, decidedBy: "Demo Admin" }],
    bills: [{ id: "bill", party: "vendor1", proj: "p1", amt: 2000, note: "Cement bill", date }],
    labour: [{ id: "worker1", name: "Demo Worker", rate: 800, active: true }], att: { [date]: { worker1: "P" } },
    mats: [{ id: "mat1", name: "Cement", unit: "bags" }], mm: [{ id: "stock1", mat: "mat1", proj: "p1", kind: "in", qty: 15, note: "Delivery", date, by: "Demo Admin" }],
  });
  return base;
}

async function runApp(sources, role) {
  const sample = fixture(role), writes = [], elements = new Map();
  let nextId = 0, subscribed = false;
  const get = (id) => {
    if (!elements.has(id)) {
      const el = { id, value: ({ mc: "Length", mv: "1", mf: "mm", mt: "cm" })[id] || "", style: {}, dataset: {}, hidden: id === "sheet" || id === "toast", className: "", innerHTML: "", textContent: "", addEventListener() {}, setAttribute() {}, focus() {}, querySelector() { return null; }, contains() { return false; } };
      el.classList = {
        contains: name => el.className.split(/\s+/).includes(name),
        add: name => { if (!el.classList.contains(name)) el.className += " " + name; },
        remove: name => { el.className = el.className.split(/\s+/).filter(s => s !== name).join(" "); },
        toggle: (name, force) => { const yes = force ?? !el.classList.contains(name); yes ? el.classList.add(name) : el.classList.remove(name); return yes; },
      };
      elements.set(id, el);
    }
    return elements.get(id);
  };
  const context = vm.createContext({
    console, CONFIG: { appName: "Cash Book" },
    document: { getElementById: get, documentElement: get("html"), addEventListener() {}, querySelector() { return null; }, querySelectorAll() { return []; } },
    localStorage: { getItem() { return null; }, setItem() {} },
    history: { replaceState() {}, pushState() {} }, location: { href: "http://localhost/" },
    addEventListener() {}, scrollTo() {}, setTimeout() { return 1; }, clearTimeout() {}, setInterval() {},
    Storage: {
      snapshot: () => structuredClone(sample), myId: () => role, loginState: async () => "in",
      refreshLogin: async () => {}, load: async () => {}, subscribe() { subscribed = true; },
      onSignedOut() {}, onOnlineChange() {}, logout() {}, newId: () => "generated-" + ++nextId,
      errorText: e => e.message,
      addTransaction: async (id, record, approved) => { writes.push({ id, record: structuredClone(record), approved }); },
      decideTransaction: async (id, ok) => { writes.push({ id, ok }); },
      auditLog: async () => [],
    },
  });
  context.window = context;
  const evaluate = code => vm.runInContext(code, context, { timeout: 2000 });
  for (const [name, code] of sources) vm.runInContext(code, context, { filename: name, timeout: 2000 });
  await new Promise(setImmediate);
  assert.equal(evaluate("SESSION"), "ready", role + " failed to start");
  assert.ok(subscribed, "Session did not subscribe");
  const result = {};
  const capture = (key, code) => { evaluate(code); result[key] = get("app").innerHTML; assert.ok(result[key].includes("workspace-header"), key); };
  if (role === "super") {
    assert.equal(evaluate("V.tab"), "firms");
    capture("firms", 'go("firms")');
    assert.match(result.firms, /Demo Firm/);
    assert.doesNotMatch(result.firms, /section-toolbar.*River Project/);
    evaluate("addFirm()"); result.newFirm = get("box").innerHTML;
    assert.match(result.newFirm, /Firm admin/);
    evaluate("editFirm('firm1')"); result.editFirm = get("box").innerHTML;
    assert.match(result.editFirm, /Firm can use the app/);
  } else {
    const routes = ["home", "projectdash", "acc", "hist", "reports", "party", "lab", "mat", "team", "src", "req", "tools", "calc", "meas"];
    if (role === "admin") routes.push("firms");
    routes.forEach(tab => capture(tab, `go(${JSON.stringify(tab)})`));
    capture("project", 'navigateProject("p1")');
    assert.match(result.project, /₹20,000\.00/);
    assert.match(result.project, /₹50,000\.00/);
    assert.equal((result.project.match(/ledger-summary-caption/g) || []).length, 1);
    result.filters = evaluate('F.q="Client advance"; JSON.stringify(filteredTx("p1").map(t=>t.id))');
    assert.equal(result.filters, '["t1"]');
    evaluate('F.q=""');
    assert.equal(evaluate('canAccessProject("p2")'), ["admin", "accountant"].includes(role));
    assert.equal(evaluate('visiblePending()'), 2);
    result.export = evaluate("JSON.stringify(exportDataRows())");
    assert.match(result.export, /Client advance/);
    assert.equal(result.export.includes("Hill receipt"), ["admin", "accountant"].includes(role));
    evaluate('editTx("t1")'); result.editEntry = get("box").innerHTML;
    assert.match(result.editEntry, /Client advance/);
    evaluate('closeSheet(); editTx()');
    // Fill native inputs directly: the mock doesn't parse the form HTML.
    Object.assign(get("f2"), { value: "500+250" });
    Object.assign(get("f3"), { value: "New test entry" });
    Object.assign(get("f7"), { value: "Petty cash" });
    Object.assign(get("f4"), { value: "source1" });
    Object.assign(get("f5"), { value: date });
    Object.assign(get("f6"), { value: "12:01" });
    evaluate('setPayMode("Cash")');
    await evaluate("doSave(false)");
    assert.equal(writes[0].record.amt, 750);
    assert.equal(writes[0].record.mode, "Cash");
    assert.equal(writes[0].approved, ["admin", "accountant"].includes(role));
    await evaluate('decide("t3", true)');
    assert.equal(writes.length, ["admin", "accountant"].includes(role) ? 2 : 1);
    result.writes = JSON.stringify(writes);
  }
  assert.equal(evaluate('safeMath("(500+250)*2")'), 1500);
  assert.ok(evaluate('Number.isNaN(safeMath("10/0"))'));
  assert.ok(evaluate('Number.isNaN(safeMath("alert(1)"))'));
  assert.equal(evaluate('money(-30000)'), "−₹30,000.00");
  return result;
}

(async () => {
  const old = process.argv[2]
    ? [["original-app.js", fs.readFileSync(process.argv[2], "utf8")], ["js/session.js", read("src/js/session.js")]]
    : null;
  for (const role of ["admin", "accountant", "manager", "staff", "super"]) {
    const result = await runApp(refactor, role);
    if (old) {
      const original = await runApp(old, role);
      assert.deepEqual(result, original, role + " differs from original");
    }
    console.log("PASS", role, "startup, views, permissions, calculator" + (role === "super" ? "" : ", filters and mocked transaction saves") + (old ? "; exact original output" : ""));
  }
  console.log("PASS: all classic production assets match source and load in order; no live Supabase calls.");
})().catch(error => { console.error(error); process.exitCode = 1; });
