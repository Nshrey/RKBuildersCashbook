/// <reference path="../pb_data/types.d.ts" />
//
// RK Builders Cash Book: server hooks. PocketBase loads this file on `pocketbase serve`.
//   1. Audit log for every create, update and delete
//   2. Approving a change request applies it
//   3. Approvals are stamped with who and when
//   4. Stock can't go below zero
// The helper code is in cashbook.js, in this folder.

// ===================== API requests =====================

onRecordCreateRequest((e) => {
  const cb = require(`${__hooks}/cashbook.js`);
  cb.inTransaction(e, (app) => {
    const name = e.collection.name;
    if (name === "transactions" || name === "change_requests") cb.stampDecision(e, null);
    if (name === "change_requests") cb.checkNewRequest(app, e.record);
    if (name === "stock_moves") cb.guardStock(app, [e.record.getString("material")], () => e.next());
    else e.next();
  });
}, "users", "projects", "parties", "sources", "materials", "workers", "transactions",
   "change_requests", "bills", "attendance", "stock_moves", "settings");

onRecordUpdateRequest((e) => {
  const cb = require(`${__hooks}/cashbook.js`);
  cb.inTransaction(e, (app) => {
    const name = e.collection.name;
    // Read again inside the transaction, in case someone else just changed it.
    const previous = app.findRecordById(name, e.record.id);
    if (name === "change_requests") cb.checkDecision(e.record, previous);
    if (name === "transactions" || name === "change_requests") cb.stampDecision(e, previous);
    if (name === "stock_moves") {
      cb.guardStock(app, [previous.getString("material"), e.record.getString("material")], () => e.next());
    } else e.next();
    if (name === "change_requests" && e.record.getString("status") === "approved") cb.applyRequest(app, e.record);
  });
}, "users", "projects", "parties", "sources", "materials", "workers", "transactions",
   "change_requests", "bills", "attendance", "stock_moves", "settings");

onRecordDeleteRequest((e) => {
  const cb = require(`${__hooks}/cashbook.js`);
  cb.inTransaction(e, (app) => {
    if (e.collection.name === "stock_moves") cb.guardStock(app, [e.record.getString("material")], () => e.next());
    else e.next();
  });
}, "users", "projects", "parties", "sources", "materials", "workers", "transactions",
   "change_requests", "bills", "attendance", "stock_moves", "settings");

// ===================== audit log =====================
// These run for every save, including ones the server makes itself: applying a change
// request, or deleting the stock moves of a deleted material.

onRecordCreateExecute((e) => {
  const cb = require(`${__hooks}/cashbook.js`);
  e.next();
  cb.audit(e.app, e.record, "create", null, cb.snapshot(e.record));
}, "users", "projects", "parties", "sources", "materials", "workers", "transactions",
   "change_requests", "bills", "attendance", "stock_moves", "settings");

onRecordUpdateExecute((e) => {
  const cb = require(`${__hooks}/cashbook.js`);
  const old = e.record.original();
  const before = cb.snapshot(old);
  const newPassword = old.getString("password:hash") !== e.record.getString("password:hash");
  e.next();
  const after = cb.snapshot(e.record);
  if (newPassword) after.password_changed = true;
  cb.audit(e.app, e.record, "update", before, after);
}, "users", "projects", "parties", "sources", "materials", "workers", "transactions",
   "change_requests", "bills", "attendance", "stock_moves", "settings");

onRecordDeleteExecute((e) => {
  const cb = require(`${__hooks}/cashbook.js`);
  const before = cb.snapshot(e.record);
  e.next();
  cb.audit(e.app, e.record, "delete", before, null);
}, "users", "projects", "parties", "sources", "materials", "workers", "transactions",
   "change_requests", "bills", "attendance", "stock_moves", "settings");
