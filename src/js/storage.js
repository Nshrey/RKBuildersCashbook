// All server calls live here. Screens never talk to PocketBase directly.
//
// The server's records and the app's objects have different shapes (for example
// amount_paise 125050 on the server is amt 1250.5 in the app), so every record is
// translated on its way in and out.
const Storage = (() => {
  // PocketBase normally serves this page, so the API is at the same address.
  const url = location.protocol.startsWith("http")
    ? location.origin
    : "http://127.0.0.1:8090";
  const pb = new PocketBase(url);
  pb.autoCancellation(false);

  const COLLECTIONS = [
    "users",
    "projects",
    "sources",
    "parties",
    "transactions",
    "change_requests",
    "bills",
    "workers",
    "attendance",
    "materials",
    "stock_moves",
    "settings",
  ];
  // Copy of the server's records: collection name -> Map(id -> record).
  const cache = {};
  const clearCache = () => COLLECTIONS.forEach((c) => (cache[c] = new Map()));
  clearCache();

  let onOnline = () => {}; // called with true or false after each server call
  let onSignedOut = () => {}; // called when the server no longer accepts the login

  // Every call goes through here, so connection loss and expired logins are
  // noticed in one place.
  async function call(work) {
    try {
      const result = await work();
      onOnline(true);
      return result;
    } catch (e) {
      if (e?.status === 0) onOnline(false);
      else if (e?.status) onOnline(true);
      if (e?.status === 401) onSignedOut();
      throw e;
    }
  }

  // ---------------- translating records ----------------

  const paise = (rupees) => Math.round(Number(rupees) * 100);
  const toServerDate = (date) => date + " 00:00:00.000Z";
  const day = (serverDate) => String(serverDate).slice(0, 10);
  const userName = (id) => cache.users.get(id)?.name || "Unknown";

  // App field -> [server field, app value to server value, server value to app value]
  const same = (v) => v;
  const TX_FIELDS = {
    acc: ["project", same, same],
    type: ["type", same, same],
    amt: ["amount_paise", paise, (v) => v / 100],
    date: ["date", toServerDate, day],
    time: ["time", same, same],
    note: ["note", same, same],
    cat: ["category", same, same],
    mode: ["mode", same, same],
    party: ["party", same, same],
    src: ["source", same, same],
  };
  function txToServer(d) {
    const out = {};
    for (const [k, [name, toServer]] of Object.entries(TX_FIELDS))
      if (k in d) out[name] = toServer(d[k]);
    return out;
  }
  function txFromServer(r) {
    const out = {};
    for (const [k, [name, , toApp]] of Object.entries(TX_FIELDS))
      if (name in r) out[k] = toApp(r[name]);
    return out;
  }

  // Everything the screens need, in the shape app.js uses.
  function snapshot() {
    const all = (c) => [...cache[c].values()];
    const byName = (a, b) => a.name.localeCompare(b.name);
    const tx = all("transactions").map((r) => ({
      id: r.id,
      ...txFromServer(r),
      photo: r.bill_photo,
      by: userName(r.created_by),
      status: r.status === "approved" ? "ok" : r.status,
      decidedBy: r.decided_by ? userName(r.decided_by) : "",
      decidedAt: r.decided_at,
    }));
    const projects = all("projects");
    const settings = all("settings")[0];
    return {
      bizName: settings?.business_name || "Cash Book",
      accounts: projects
        .map((p) => ({
          id: p.id,
          name: p.name,
          kind: p.kind === "other" ? "person" : "site",
        }))
        .sort(byName),
      sources: all("sources")
        .map((s) => ({ id: s.id, name: s.name }))
        .sort(byName),
      parties: all("parties")
        .map((p) => ({ id: p.id, name: p.name, type: p.type }))
        .sort(byName),
      team: all("users")
        .map((u) => ({
          id: u.id,
          name: u.name,
          role: u.role,
          phone: u.phone,
          active: u.active,
          // Admin and Accountant see every project, so they have no list.
          projectIds: ["admin", "accountant"].includes(u.role)
            ? undefined
            : projects.filter((p) => p.members.includes(u.id)).map((p) => p.id),
        }))
        .sort(byName),
      // Rejected entries are kept apart so that no total can count them.
      tx: tx.filter((t) => t.status !== "rejected"),
      rejected: tx.filter((t) => t.status === "rejected"),
      reqs: all("change_requests")
        .filter((r) => r.status === "pending")
        .map((r) => ({
          id: r.id,
          tx: r.transaction,
          action: r.action,
          data: txFromServer(r.proposed || {}),
          who: userName(r.requested_by),
          date: day(r.created),
        })),
      bills: all("bills").map((b) => ({
        id: b.id,
        party: b.party,
        proj: b.project,
        amt: b.amount_paise / 100,
        note: b.note,
        date: day(b.date),
      })),
      labour: all("workers")
        .map((w) => ({
          id: w.id,
          name: w.name,
          rate: w.daily_wage_paise / 100,
          active: w.active,
        }))
        .sort(byName),
      // att["2026-12-25"][worker id] = "P", "A", "H" or "OT"
      att: all("attendance").reduce((att, a) => {
        (att[day(a.date)] ||= {})[a.worker] = a.mark;
        return att;
      }, {}),
      mats: all("materials")
        .map((m) => ({ id: m.id, name: m.name, unit: m.unit }))
        .sort(byName),
      mm: all("stock_moves").map((m) => ({
        id: m.id,
        mat: m.material,
        proj: m.project,
        kind: m.kind,
        qty: m.qty,
        note: m.note,
        date: day(m.date),
        by: userName(m.created_by),
      })),
    };
  }

  // ---------------- loading and live updates ----------------

  async function load() {
    const lists = await call(() =>
      Promise.all(
        COLLECTIONS.map((c) => pb.collection(c).getFullList({ batch: 1000 })),
      ),
    );
    COLLECTIONS.forEach((c, i) => {
      cache[c] = new Map(lists[i].map((r) => [r.id, r]));
    });
  }

  const keep = (collection, record) => cache[collection].set(record.id, record);

  // Calls onChange() when a record changes, or onChange(true) when everything should be
  // loaded again: after a reconnect, or when project access may have changed.
  async function subscribe(onChange) {
    let connected = false;
    await pb.realtime.subscribe("PB_CONNECT", () => {
      if (connected) onChange(true); // a reconnect: updates may have been missed
      connected = true;
    });
    await Promise.all(
      COLLECTIONS.map((c) =>
        pb.collection(c).subscribe("*", ({ action, record }) => {
          if (action === "delete") cache[c].delete(record.id);
          else keep(c, record);
          onChange(c === "projects" || c === "users");
        }),
      ),
    );
  }

  // ---------------- writing ----------------

  // PocketBase ids are 15 characters, a-z and 0-9.
  function newId() {
    const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
    return [...crypto.getRandomValues(new Uint8Array(15))]
      .map((n) => chars[n % 36])
      .join("");
  }

  // Forms pick the id before saving. If the connection drops after the server saved the
  // record but before the answer arrived, saving again finds that record instead of
  // adding the same entry twice.
  async function create(collection, id, data) {
    const record = await call(async () => {
      try {
        return await pb.collection(collection).create({ id, ...data });
      } catch (e) {
        if (!e?.response?.data?.id) throw e;
        return pb.collection(collection).getOne(id);
      }
    });
    keep(collection, record);
  }
  async function update(collection, id, data) {
    keep(
      collection,
      await call(() => pb.collection(collection).update(id, data)),
    );
  }
  async function remove(collection, id) {
    await call(() => pb.collection(collection).delete(id));
    cache[collection].delete(id);
  }

  // photo: a data: URL = new photo, "" = no photo, anything else = leave as it is.
  async function photoField(photo) {
    if (photo === "") return { bill_photo: null };
    if (!String(photo).startsWith("data:")) return {};
    const blob = await (await fetch(photo)).blob();
    return { bill_photo: new File([blob], "bill.jpg", { type: blob.type }) };
  }

  async function addTransaction(id, d, approved) {
    await create("transactions", id, {
      ...txToServer(d),
      ...(d.photo ? await photoField(d.photo) : {}),
      created_by: pb.authStore.record.id,
      status: approved ? "approved" : "pending",
    });
  }
  async function updateTransaction(id, d) {
    await update("transactions", id, {
      ...txToServer(d),
      ...(await photoField(d.photo)),
    });
  }
  const deleteTransaction = async (id) => {
    await remove("transactions", id);
    // The server deletes its change requests with it.
    for (const r of cache.change_requests.values())
      if (r.transaction === id) cache.change_requests.delete(r.id);
  };
  const decideTransaction = (id, ok) =>
    update("transactions", id, { status: ok ? "approved" : "rejected" });

  // Asks for only the values that differ from the entry. Returns false if none do.
  async function requestEdit(id, tx, d) {
    const before = txToServer(tx),
      after = txToServer(d);
    const proposed = Object.fromEntries(
      Object.entries(after).filter(([k, v]) => v !== before[k]),
    );
    if (!Object.keys(proposed).length) return false;
    await requestChange(id, { transaction: tx.id, action: "edit", proposed });
    return true;
  }
  const requestDelete = (id, txId) =>
    requestChange(id, { transaction: txId, action: "delete" });
  const requestChange = (id, data) =>
    create("change_requests", id, {
      ...data,
      requested_by: pb.authStore.record.id,
      status: "pending",
    });
  async function decideRequest(req, ok) {
    await update("change_requests", req.id, {
      status: ok ? "approved" : "declined",
    });
    if (!ok) return;
    // The server has applied the request to the entry.
    if (req.action === "delete") cache.transactions.delete(req.tx);
    else
      keep(
        "transactions",
        await call(() => pb.collection("transactions").getOne(req.tx)),
      );
  }

  const addProject = (id, { name, kind, members }) =>
    create("projects", id, {
      name,
      kind: kind === "person" ? "other" : "site",
      status: "active",
      members,
    });
  const changeProjectMembers = (id, add, removeIds) =>
    update("projects", id, { "members+": add, "members-": removeIds });
  const deleteProject = (id) => remove("projects", id);

  const addSource = (id, name) => create("sources", id, { name });
  async function deleteSource(id) {
    await remove("sources", id);
    for (const t of cache.transactions.values())
      if (t.source === id) t.source = "";
  }

  // ---------------- vendors and bills ----------------

  const addParty = (id, name, type) => create("parties", id, { name, type });
  async function deleteParty(id) {
    await remove("parties", id);
    for (const t of cache.transactions.values())
      if (t.party === id) t.party = "";
  }
  const addBill = (id, b) =>
    create("bills", id, {
      party: b.party,
      project: b.proj,
      amount_paise: paise(b.amt),
      note: b.note,
      date: toServerDate(b.date),
      created_by: pb.authStore.record.id,
    });
  const deleteBill = (id) => remove("bills", id);

  // ---------------- labour ----------------

  const addWorker = (id, name, wage) =>
    create("workers", id, {
      name,
      daily_wage_paise: paise(wage),
      active: true,
    });
  // Deleting a worker would delete their attendance too, so they are switched off.
  const removeWorker = (id) => update("workers", id, { active: false });

  // mark: "P", "A", "H", "OT", or "" for no mark.
  async function setAttendance(worker, date, mark) {
    const marked_by = pb.authStore.record.id;
    const saved = [...cache.attendance.values()].find(
      (a) => a.worker === worker && day(a.date) === date,
    );
    if (saved && !mark) return remove("attendance", saved.id);
    if (saved) return update("attendance", saved.id, { mark, marked_by });
    if (!mark) return;
    try {
      await create("attendance", newId(), {
        worker,
        date: toServerDate(date),
        mark,
        marked_by,
      });
    } catch (e) {
      // Someone else marked this worker a moment ago: change that mark instead.
      if (!e?.response?.data?.worker && !e?.response?.data?.date) throw e;
      const other = await call(() =>
        pb.collection("attendance").getFirstListItem(
          pb.filter("worker = {:worker} && date = {:date}", {
            worker,
            date: toServerDate(date),
          }),
        ),
      );
      await update("attendance", other.id, { mark, marked_by });
    }
  }

  // ---------------- materials ----------------

  const addMaterial = (id, name, unit) =>
    create("materials", id, { name, unit });
  async function deleteMaterial(id) {
    await remove("materials", id);
    // The server deletes its stock movements with it.
    for (const m of cache.stock_moves.values())
      if (m.material === id) cache.stock_moves.delete(m.id);
  }
  const addStockMove = (id, m) =>
    create("stock_moves", id, {
      material: m.mat,
      project: m.proj,
      kind: m.kind,
      qty: m.qty,
      note: m.note,
      date: toServerDate(m.date),
      created_by: pb.authStore.record.id,
    });
  const deleteStockMove = (id) => remove("stock_moves", id);

  // ---------------- people ----------------

  // The same number can be typed as 98765 43210, 098765..., or +91 98765...
  function cleanPhone(text) {
    const digits = String(text).replace(/\D/g, "");
    return digits.length > 10
      ? digits.replace(/^(91|0)(?=\d{10}$)/, "")
      : digits;
  }
  const passwordFields = (password) =>
    password ? { password, passwordConfirm: password } : {};
  const addMember = (id, { name, phone, role, password }) =>
    create("users", id, {
      name,
      phone,
      role,
      active: true,
      ...passwordFields(password),
    });
  const updateMember = (id, { password, ...data }) =>
    update("users", id, { ...data, ...passwordFields(password) });
  const renameMe = (name) => update("users", pb.authStore.record.id, { name });
  async function changeMyPassword(oldPassword, password) {
    const me = pb.authStore.record;
    await update("users", me.id, {
      oldPassword,
      ...passwordFields(password),
    });
    // The server ends every session of this person, so sign in again here.
    await login(me.phone, password);
  }

  // ---------------- login ----------------

  async function login(phone, password) {
    const users = pb.collection("users");
    try {
      await call(() => users.authWithPassword(cleanPhone(phone), password));
    } catch (e) {
      // An account made in the dashboard may have its number saved as +91...
      const typed = String(phone).replace(/[^\d+]/g, "");
      if (e?.status !== 400 || typed === cleanPhone(phone)) throw e;
      await call(() => users.authWithPassword(typed, password));
    }
  }
  function logout() {
    pb.authStore.clear();
    clearCache();
    pb.realtime.unsubscribe().catch(() => {});
  }
  // Checks with the server that the login still works, and picks up a changed role.
  const refreshLogin = () => call(() => pb.collection("users").authRefresh());

  // ---------------- reading on demand ----------------

  // Bill photos are private, so each link needs a short-lived key from the server.
  async function photoUrl(txId) {
    const record = cache.transactions.get(txId);
    const token = await call(() => pb.files.getToken());
    return pb.files.getURL(record, record.bill_photo, { token });
  }
  async function photoData(txId) {
    const link = await photoUrl(txId);
    const res = await fetch(link);
    if (!res.ok) throw new Error("The bill photo couldn't be copied.");
    const blob = await res.blob();
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }
  async function auditLog(count) {
    const page = await call(() =>
      pb
        .collection("audit_log")
        .getList(1, count, { sort: "-created,-@rowid" }),
    );
    return page.items.map((r) => ({
      at: r.created,
      who: r.user ? userName(r.user) : "Server dashboard",
      collection: r.collection_name,
      action: r.action,
      before: r.before,
      after: r.after,
    }));
  }

  // A message for the person, from any error a server call can throw.
  function errorText(e) {
    if (e?.status === 0)
      return "Not saved: no connection to the server. Check your internet and try again.";
    const fields = Object.entries(e?.response?.data || {});
    if (fields.length)
      return fields
        .map(([k, v]) => `${k.replace(/_/g, " ")}: ${v.message}`)
        .join(" ");
    if (e?.status === 403 || e?.status === 404)
      return "You don't have permission to do that, or it no longer exists.";
    return e?.response?.message || e?.message || "Something went wrong.";
  }

  return {
    newId,
    load,
    snapshot,
    subscribe,
    login,
    logout,
    refreshLogin,
    cleanPhone,
    errorText,
    addTransaction,
    updateTransaction,
    deleteTransaction,
    decideTransaction,
    requestEdit,
    requestDelete,
    decideRequest,
    addProject,
    changeProjectMembers,
    deleteProject,
    addSource,
    deleteSource,
    addParty,
    deleteParty,
    addBill,
    deleteBill,
    addWorker,
    removeWorker,
    setAttendance,
    addMaterial,
    deleteMaterial,
    addStockMove,
    deleteStockMove,
    addMember,
    updateMember,
    renameMe,
    changeMyPassword,
    photoUrl,
    photoData,
    auditLog,
    isLoggedIn: () => pb.authStore.isValid,
    myId: () => pb.authStore.record?.id || "",
    onOnlineChange: (fn) => (onOnline = fn),
    onSignedOut: (fn) => (onSignedOut = fn),
  };
})();
