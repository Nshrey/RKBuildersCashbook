// Shared code for main.pb.js. PocketBase runs every hook in its own sandbox, so
// each hook loads this file with require() instead of using outer variables.

const ACTOR_KEY = "cashbook.actor";

// Fields a change request may alter. Status, who created it and the
// approval stamps are never open to a request.
const EDITABLE = ["project", "type", "amount_paise", "date", "time", "note", "category", "mode", "party", "source"];

// Runs an API write, and everything the hooks add to it, as one database transaction:
// either all of it is saved or none of it. Also remembers who is asking, for the audit
// log. Only one write transaction runs at a time, so the stored name can't get mixed up.
function inTransaction(e, work) {
  const outerApp = e.app;
  outerApp.runInTransaction((txApp) => {
    e.app = txApp;
    txApp.store().set(ACTOR_KEY, actorId(e));
    try {
      work(txApp);
    } finally {
      txApp.store().remove(ACTOR_KEY);
      e.app = outerApp;
    }
  });
}

// The app user making the request, or "" for a superuser (dashboard, import script).
function actorId(e) {
  return e.auth && !e.hasSuperuserAuth() ? e.auth.id : "";
}

// ---------------- audit log ----------------

function snapshot(record) {
  // publicExport leaves out hidden fields such as the password hash.
  const data = JSON.parse(JSON.stringify(record.publicExport()));
  ["collectionId", "collectionName", "expand"].forEach((k) => delete data[k]);
  return data;
}

function audit(app, record, action, before, after) {
  const row = new Record(app.findCollectionByNameOrId("audit_log"));
  row.set("user", app.store().get(ACTOR_KEY) || "");
  row.set("collection_name", record.collection().name);
  row.set("record_id", record.id);
  row.set("action", action);
  row.set("before", before);
  row.set("after", after);
  app.save(row);
}

// ---------------- approval stamps ----------------

// Fills in decided_by / decided_at from the logged-in user, ignoring what the app sent.
// `previous` is the saved record, or null for a new one. A superuser's own values are
// kept, so the import script can carry over old approvals.
function stampDecision(e, previous) {
  if (e.hasSuperuserAuth()) return;
  const status = e.record.getString("status");
  if (previous && previous.getString("status") === status) {
    e.record.set("decided_by", previous.get("decided_by"));
    e.record.set("decided_at", previous.get("decided_at"));
  } else if (status === "pending") {
    e.record.set("decided_by", "");
    e.record.set("decided_at", "");
  } else {
    e.record.set("decided_by", e.auth.id);
    e.record.set("decided_at", new DateTime());
  }
}

// ---------------- change requests ----------------

// Returns the transaction with the requested edit filled in (not saved yet).
function withProposedEdit(app, request) {
  let proposed = null;
  try { proposed = JSON.parse(request.getString("proposed")); } catch (_) { /* handled below */ }
  if (!proposed || typeof proposed !== "object" || Array.isArray(proposed) || !Object.keys(proposed).length) {
    throw new BadRequestError("The change request doesn't say what to change.");
  }
  const notAllowed = Object.keys(proposed).filter((k) => !EDITABLE.includes(k));
  if (notAllowed.length) {
    throw new BadRequestError("A change request can't change: " + notAllowed.join(", ") + ".");
  }
  const entry = app.findRecordById("transactions", request.getString("transaction"));
  Object.keys(proposed).forEach((k) => entry.set(k, proposed[k]));
  return entry;
}

// Refuses an edit that could never be saved while the person asking can still fix it.
function checkNewRequest(app, request) {
  if (request.getString("action") !== "edit") return;
  const entry = withProposedEdit(app, request);
  try { app.validate(entry); }
  catch (err) { throw new BadRequestError("The requested change isn't valid: " + err); }
}

// Only the decision can be changed on a request, and only once.
function checkDecision(request, previous) {
  if (previous.getString("status") !== "pending") {
    throw new BadRequestError("This change request has already been decided.");
  }
  ["transaction", "action", "proposed", "requested_by"].forEach((k) => request.set(k, previous.get(k)));
}

function applyRequest(app, request) {
  if (request.getString("action") === "delete") {
    // This also removes the request itself; the audit log keeps both.
    app.delete(app.findRecordById("transactions", request.getString("transaction")));
    return;
  }
  const entry = withProposedEdit(app, request);
  try { app.save(entry); }
  catch (err) { throw new BadRequestError("The requested change couldn't be applied: " + err); }
}

// ---------------- stock ----------------

function stockOf(app, materialId) {
  const row = new DynamicModel({ qty: -0 }); // -0 = a decimal number
  app.db()
    .newQuery("SELECT COALESCE(SUM(CASE WHEN kind = 'in' THEN qty ELSE -qty END), 0) AS qty FROM stock_moves WHERE material = {:m}")
    .bind({ m: materialId })
    .one(row);
  return row.qty;
}

// Runs a stock change and refuses it if it takes a material below zero. Adding stock to
// a material that is already below zero stays possible.
function guardStock(app, materialIds, change) {
  const ids = materialIds.filter((id, i) => id && materialIds.indexOf(id) === i);
  const before = ids.map((id) => stockOf(app, id));
  change();
  ids.forEach((id, i) => {
    const after = stockOf(app, id);
    if (after < -1e-6 && after < before[i]) {
      const m = app.findRecordById("materials", id);
      const have = Math.round(before[i] * 1000) / 1000;
      throw new BadRequestError("Not enough stock: only " + have + " " + m.getString("unit") + " of " + m.getString("name") + " available.");
    }
  });
}

module.exports = {
  inTransaction, snapshot, audit, stampDecision,
  checkNewRequest, checkDecision, applyRequest, guardStock,
};
