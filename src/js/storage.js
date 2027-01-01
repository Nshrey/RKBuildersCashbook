// All server calls live here. Screens never talk to Supabase directly.
//
// The server's records and the app's objects have different shapes (for example
// amount_paise 125050 on the server is amt 1250.5 in the app), so every record is
// translated on its way in and out.
const Storage = (() => {
  const LOGIN_KEY = "cashbook-login"; // where the browser remembers the login
  const sb = supabase.createClient(CONFIG.supabaseUrl, CONFIG.supabaseKey, {
    auth: { storageKey: LOGIN_KEY, detectSessionInUrl: false },
  });
  let me = null; // the logged-in person's id
  let superAdmin = false; // may they add firms and switch them on or off?
  let allFirms = []; // for a Super Admin: every firm, with its admins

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
    "firms", // only their own
  ];
  // Copy of the server's records: collection name -> Map(id -> record).
  const cache = {};
  const clearCache = () => {
    COLLECTIONS.forEach((c) => (cache[c] = new Map()));
    superAdmin = false;
    allFirms = [];
  };
  clearCache();

  let onOnline = () => {}; // called with true or false after each server call
  let onSignedOut = () => {}; // called when the server no longer accepts the login

  // Every call goes through here, so connection loss and expired logins are noticed in
  // one place. Supabase returns errors instead of throwing them; this throws them, with
  // the HTTP status, or status 0 if the server couldn't be reached.
  async function call(work) {
    const { data, error, status } = await work();
    if (!error) {
      onOnline(true);
      return data;
    }
    const e = new Error(error.message);
    e.code = error.code;
    e.status = Number(error.status || status) || 0;
    if (error.context instanceof Response) {
      // The "team" function answered with an explanation.
      e.status = error.context.status;
      const answer = await error.context.json().catch(() => null);
      if (answer?.message) e.message = answer.message;
    }
    // Without a connection the login can't be renewed, and the call goes out without it.
    if (e.status === 401 && (await loginState()) === "unknown") e.status = 0;
    onOnline(e.status !== 0);
    if (e.status === 401) onSignedOut();
    throw e;
  }

  // "in", "out", or "unknown" if the login has to be renewed but there's no connection.
  async function loginState() {
    const { data, error } = await sb.auth.getSession();
    if (data.session) {
      me = data.session.user.id;
      return "in";
    }
    return error?.name === "AuthRetryableFetchError" ? "unknown" : "out";
  }

  // ---------------- translating records ----------------

  const paise = (rupees) => Math.round(Number(rupees) * 100);
  const day = (timestamp) => String(timestamp).slice(0, 10);
  // An empty choice is "" in the app and null on the server.
  const toRef = (id) => id || null;
  const fromRef = (id) => id || "";
  // Approval limits: empty on the server means any amount.
  const limit = (v) => (v === null ? Infinity : v / 100);
  const userName = (id) => cache.users.get(id)?.name || "Unknown";

  // App field -> [server field, app value to server value, server value to app value]
  const same = (v) => v;
  const TX_FIELDS = {
    acc: ["project", same, same],
    type: ["type", same, same],
    amt: ["amount_paise", paise, (v) => v / 100],
    date: ["date", same, same],
    time: ["time", same, same],
    note: ["note", same, same],
    cat: ["category", same, same],
    mode: ["mode", same, same],
    party: ["party", toRef, fromRef],
    worker: ["worker", toRef, fromRef],
    src: ["source", toRef, fromRef],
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
      photo: r.bill_photo || "",
      by: userName(r.created_by),
      byId: r.created_by,
      status: r.status === "approved" ? "ok" : r.status,
      decidedBy: r.decided_by ? userName(r.decided_by) : "",
      decidedAt: r.decided_at,
    }));
    const projects = all("projects");
    const firm = all("firms")[0];
    return {
      bizName: firm?.name || "",
      superAdmin,
      firms: allFirms,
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
          hidden: u.hidden || [],
          own: limit(u.own_limit_paise),
          approve: limit(u.approve_limit_paise),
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
          whoId: r.requested_by,
          date: day(r.created),
        })),
      bills: all("bills").map((b) => ({
        id: b.id,
        party: b.party,
        proj: b.project,
        amt: b.amount_paise / 100,
        note: b.note,
        date: b.date,
      })),
      labour: all("workers")
        .map((w) => ({
          id: w.id,
          name: w.name,
          rate: w.daily_wage_paise / 100,
          active: w.active,
        }))
        .sort(byName),
      // att["2026-12-25"][worker id] = "P" (full day), "H" (half day) or "A"
      att: all("attendance").reduce((att, a) => {
        (att[a.date] ||= {})[a.worker] = a.mark;
        return att;
      }, {}),
      // ot["2026-12-25"][worker id] = { hours, amt }, only where there is overtime
      ot: all("attendance").reduce((ot, a) => {
        if (a.ot_hours || a.ot_paise)
          (ot[a.date] ||= {})[a.worker] = {
            hours: a.ot_hours,
            amt: a.ot_paise / 100,
          };
        return ot;
      }, {}),
      mats: all("materials")
        .map((m) => ({ id: m.id, name: m.name, unit: m.unit }))
        .sort(byName),
      mm: all("stock_moves").map((m) => ({
        id: m.id,
        mat: m.material,
        proj: fromRef(m.project),
        kind: m.kind,
        qty: m.qty,
        note: m.note,
        date: m.date,
        by: userName(m.created_by),
      })),
    };
  }

  // ---------------- loading and live updates ----------------

  // Supabase sends at most 1000 rows at a time, so ask again for the ones after the last.
  const PAGE = 1000;
  async function loadAll(collection) {
    const rows = [];
    for (;;) {
      const page = await call(() => {
        const next = sb.from(collection).select().order("id").limit(PAGE);
        return rows.length ? next.gt("id", rows.at(-1).id) : next;
      });
      rows.push(...page);
      if (page.length < PAGE) return rows;
    }
  }
  // Changes that arrive while everything is being loaded may not be in the loaded rows,
  // so they are remembered and made again afterwards.
  const loading = new Set();
  async function load() {
    const changes = [];
    loading.add(changes);
    try {
      const [lists] = await Promise.all([
        Promise.all(COLLECTIONS.map(loadAll)),
        superAdmin && loadFirms(),
      ]);
      COLLECTIONS.forEach((c, i) => {
        cache[c] = new Map(lists[i].map((r) => [r.id, r]));
      });
      changes.forEach((change) => change());
    } finally {
      loading.delete(changes);
    }
  }
  function changeCache(change) {
    change();
    loading.forEach((changes) => changes.push(change));
  }
  const keep = (collection, record) =>
    changeCache(() => cache[collection].set(record.id, record));
  const drop = (collection, id) =>
    changeCache(() => cache[collection].delete(id));

  // Calls onChange() when a record changes, or onChange(true) when everything should be
  // loaded again: when project access may have changed, or when updates start arriving,
  // because changes made while there was no connection were missed.
  let channel = null;
  function subscribe(onChange) {
    if (channel) sb.removeChannel(channel);
    channel = sb
      .channel("changes")
      .on(
        "postgres_changes",
        { event: "*", schema: "public" },
        ({ eventType, table, new: record, old }) => {
          if (eventType === "DELETE") {
            // Deletions are announced to everyone, by id only, so this can be another firm's.
            const ours = cache[table].has(old.id);
            drop(table, old.id);
            if (!ours) return;
          } else keep(table, record);
          onChange(table === "projects" || table === "users");
        },
      )
      .on("system", {}, ({ extension, status }) => {
        if (extension === "postgres_changes" && status === "ok") onChange(true);
      })
      .subscribe();
  }

  // ---------------- writing ----------------

  const newId = () => crypto.randomUUID();

  // Forms pick the id before saving. If the connection drops after the server saved the
  // record but before the answer arrived, saving again finds that record instead of
  // adding the same entry twice.
  async function create(collection, id, data) {
    let record;
    try {
      record = await call(() =>
        sb
          .from(collection)
          .insert({ id, ...data })
          .select()
          .single(),
      );
    } catch (e) {
      if (e.code !== "23505" || !e.message.includes("_pkey")) throw e;
      record = await getOne(collection, id);
    }
    keep(collection, record);
    return record;
  }
  const getOne = (collection, id) =>
    call(() => sb.from(collection).select().eq("id", id).single());
  // .single() makes it an error if the person isn't allowed to change the record.
  async function update(collection, id, data) {
    keep(
      collection,
      await call(() =>
        sb.from(collection).update(data).eq("id", id).select().single(),
      ),
    );
  }
  async function remove(collection, id) {
    await call(() =>
      sb.from(collection).delete().eq("id", id).select("id").single(),
    );
    drop(collection, id);
  }

  // ---------------- entries ----------------

  const photos = () => sb.storage.from("bills");
  // photo: a data: URL = new photo, "" = no photo, anything else = leave as it is.
  async function photoField(photo) {
    if (photo === "") return { bill_photo: null };
    if (!String(photo).startsWith("data:")) return {};
    const blob = await (await fetch(photo)).blob();
    const path = `${me}/${newId()}`;
    await call(() => photos().upload(path, blob, { contentType: blob.type }));
    return { bill_photo: path };
  }
  // Removes photo files no entry uses any more. The server refuses to delete one that
  // is in use, and a file left behind does no harm, so nobody has to wait for this.
  function tidyPhotos(...paths) {
    const files = paths.filter(Boolean);
    if (files.length)
      photos()
        .remove(files)
        .catch(() => {});
  }

  async function addTransaction(id, d, approved) {
    const photo = d.photo ? await photoField(d.photo) : {};
    try {
      const saved = await create("transactions", id, {
        ...txToServer(d),
        ...photo,
        created_by: me,
        status: approved ? "approved" : "pending",
      });
      if (saved.bill_photo !== photo.bill_photo) tidyPhotos(photo.bill_photo);
    } catch (e) {
      tidyPhotos(photo.bill_photo);
      throw e;
    }
  }
  async function updateTransaction(id, d) {
    const before = cache.transactions.get(id)?.bill_photo;
    const photo = await photoField(d.photo);
    try {
      await update("transactions", id, { ...txToServer(d), ...photo });
    } catch (e) {
      tidyPhotos(photo.bill_photo);
      throw e;
    }
    if ("bill_photo" in photo) tidyPhotos(before);
  }
  const deleteTransaction = async (id) => {
    const photo = cache.transactions.get(id)?.bill_photo;
    await remove("transactions", id);
    tidyPhotos(photo);
    // The server deletes its change requests with it.
    for (const r of cache.change_requests.values())
      if (r.transaction === id) drop("change_requests", r.id);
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
      requested_by: me,
      status: "pending",
    });
  async function decideRequest(req, ok) {
    await update("change_requests", req.id, {
      status: ok ? "approved" : "declined",
    });
    if (!ok) return;
    // The server has applied the request to the entry.
    if (req.action === "delete") {
      tidyPhotos(cache.transactions.get(req.tx)?.bill_photo);
      drop("transactions", req.tx);
      drop("change_requests", req.id);
    } else keep("transactions", await getOne("transactions", req.tx));
  }

  const addProject = (id, { name, kind, members }) =>
    create("projects", id, {
      name,
      kind: kind === "person" ? "other" : "site",
      status: "active",
      members,
    });
  async function changeProjectMembers(id, add, removeIds) {
    keep(
      "projects",
      await call(() =>
        sb
          .rpc("change_project_members", {
            project_id: id,
            add_ids: add,
            remove_ids: removeIds,
          })
          .single(),
      ),
    );
  }
  const deleteProject = (id) => remove("projects", id);

  const addSource = (id, name) => create("sources", id, { name });
  async function deleteSource(id) {
    await remove("sources", id);
    for (const t of cache.transactions.values())
      if (t.source === id) t.source = null;
  }

  // ---------------- vendors and bills ----------------

  const addParty = (id, name, type) => create("parties", id, { name, type });
  async function deleteParty(id) {
    await remove("parties", id);
    for (const t of cache.transactions.values())
      if (t.party === id) t.party = null;
  }
  const addBill = (id, b) =>
    create("bills", id, {
      party: b.party,
      project: b.proj,
      amount_paise: paise(b.amt),
      note: b.note,
      date: b.date,
      created_by: me,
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

  // mark: "P", "A", "H", or "" for no mark. Overtime on that day stays as it is.
  async function setAttendance(worker, date, mark) {
    if (mark) {
      // Replaces the mark if there already is one for this worker and day.
      const record = await call(() =>
        sb
          .from("attendance")
          .upsert(
            { worker, date, mark, marked_by: me },
            { onConflict: "worker,date" },
          )
          .select()
          .single(),
      );
      return keep("attendance", record);
    }
    await call(() =>
      sb.from("attendance").delete().eq("worker", worker).eq("date", date),
    );
    for (const a of cache.attendance.values())
      if (a.worker === worker && a.date === date) drop("attendance", a.id);
  }

  // The day needs a mark first; its overtime is part of the same record.
  const setOvertime = async (worker, date, hours, amt) =>
    keep(
      "attendance",
      await call(() =>
        sb
          .from("attendance")
          .update({ ot_hours: hours, ot_paise: paise(amt), marked_by: me })
          .eq("worker", worker)
          .eq("date", date)
          .select()
          .single(),
      ),
    );

  // ---------------- materials ----------------

  const addMaterial = (id, name, unit) =>
    create("materials", id, { name, unit });
  async function deleteMaterial(id) {
    await remove("materials", id);
    // The server deletes its stock movements with it.
    for (const m of cache.stock_moves.values())
      if (m.material === id) drop("stock_moves", m.id);
  }
  const addStockMove = (id, m) =>
    create("stock_moves", id, {
      material: m.mat,
      project: toRef(m.proj),
      kind: m.kind,
      qty: m.qty,
      note: m.note,
      date: m.date,
      created_by: me,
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
  // Logins can only be made and changed by the server's "team" function.
  const team = (body) => call(() => sb.functions.invoke("team", { body }));
  const addMember = async (id, { name, phone, role, password }) =>
    keep(
      "users",
      await team({ action: "add", id, name, phone, role, password }),
    );
  async function updateMember(id, { password, phone, ...data }) {
    const login = {};
    if (password) login.password = password;
    if (phone && phone !== cache.users.get(id)?.phone) login.phone = phone;
    if (Object.keys(login).length)
      keep("users", await team({ action: "update", id, ...login }));
    await update("users", id, data);
  }
  const setAccess = (id, { hidden, own, approve }) =>
    update("users", id, {
      hidden,
      own_limit_paise: own === Infinity ? null : paise(own),
      approve_limit_paise: approve === Infinity ? null : paise(approve),
    });
  const renameMe = (name) => update("users", me, { name });
  const renameFirm = (name) =>
    update("firms", cache.firms.keys().next().value, { name });
  // The server also ends this person's sessions on other phones.
  const changeMyPassword = (oldPassword, password) =>
    call(() => sb.auth.updateUser({ password, current_password: oldPassword }));

  // ---------------- firms, for a Super Admin ----------------

  async function loadFirms() {
    allFirms = await call(() => sb.rpc("list_firms"));
  }
  async function addFirm(id, { firmName, ...admin }) {
    await team({ action: "add_firm", firm: id, firmName, ...admin });
    await loadFirms();
  }
  async function changeFirm(id, { name, active }) {
    await call(() =>
      sb.rpc("change_firm", { firm_id: id, new_name: name, is_active: active }),
    );
    await loadFirms();
    if (cache.firms.has(id)) keep("firms", { ...cache.firms.get(id), name });
  }
  async function changeFirmAdmin(id, login) {
    await team({ action: "update", id, ...login });
    await loadFirms();
  }

  // ---------------- login ----------------

  // Supabase logins need an email, so each phone number has one that can't receive mail.
  // The "team" function makes them the same way.
  async function login(phone, password) {
    const { user } = await call(() =>
      sb.auth.signInWithPassword({
        email: cleanPhone(phone) + "@cashbook.invalid",
        password,
      }),
    );
    me = user.id;
    try {
      await refreshLogin();
    } catch (e) {
      logout();
      throw e;
    }
  }
  function logout() {
    clearCache();
    if (channel) sb.removeChannel(channel);
    channel = null;
    me = null;
    sb.auth
      .signOut({ scope: "local" })
      .then(({ error }) => {
        // Without a connection Supabase keeps the login, so forget it here.
        if (error && !me) localStorage.removeItem(LOGIN_KEY);
      })
      .catch(() => {});
  }
  // Checks with the server that this person may still use the app. The server shows
  // nothing to someone who is deactivated or whose session was ended.
  async function refreshLogin() {
    const [rows, isSuper] = await Promise.all([
      call(() => sb.from("users").select().eq("id", me)),
      call(() => sb.rpc("i_am_super_admin")),
    ]);
    superAdmin = isSuper;
    if (rows.length || superAdmin) return;
    const e = new Error("This account can't be used.");
    e.status = 403;
    throw e;
  }
  sb.auth.onAuthStateChange((event) => {
    if (event === "SIGNED_OUT") onSignedOut();
  });

  // ---------------- reading on demand ----------------

  // Bill photos are private, so each link is made for one person and stops working soon.
  async function photoUrl(txId) {
    const path = cache.transactions.get(txId).bill_photo;
    const { signedUrl } = await call(() => photos().createSignedUrl(path, 300));
    return signedUrl;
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
  // Newest first. before: the id of the last one already shown; from and to: days.
  async function auditLog({ count, before, who, what, from, to }) {
    const rows = await call(() => {
      let q = sb.from("audit_log").select();
      if (before) q = q.lt("id", before);
      if (who) q = q.eq("user", who);
      if (what === "decisions")
        q = q
          .in("collection_name", ["transactions", "change_requests"])
          .eq("action", "update")
          .eq("before->>status", "pending")
          .neq("after->>status", "pending");
      else if (what) q = q.eq("collection_name", what);
      // The whole day, in the time zone of this phone or computer.
      if (from) q = q.gte("created", new Date(from + "T00:00:00").toISOString());
      if (to) q = q.lte("created", new Date(to + "T23:59:59.999").toISOString());
      return q.order("id", { ascending: false }).limit(count);
    });
    return rows.map((r) => ({
      id: r.id,
      at: r.created,
      who: r.user ? userName(r.user) : "Super Admin",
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
    if (e?.code === "23503")
      return "That can't be done: other records still use this, or something it needs was removed.";
    if (e?.code === "23505") return "This already exists.";
    if (/^2[23]/.test(e?.code || ""))
      return "One of the values isn't valid. Check them and try again.";
    // A message written for people, from the database rules.
    if (e?.code === "P0001") return e.message;
    if (e?.code === "42501" || e?.code === "PGRST116" || e?.status === 401)
      return "You don't have permission to do that, or it no longer exists.";
    if (e?.code === "current_password_invalid")
      return "The current password is wrong.";
    return e?.message || "Something went wrong.";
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
    setOvertime,
    addMaterial,
    deleteMaterial,
    addStockMove,
    deleteStockMove,
    addMember,
    updateMember,
    setAccess,
    renameMe,
    renameFirm,
    addFirm,
    changeFirm,
    changeFirmAdmin,
    changeMyPassword,
    photoUrl,
    photoData,
    auditLog,
    loginState,
    myId: () => me || "",
    onOnlineChange: (fn) => (onOnline = fn),
    onSignedOut: (fn) => (onSignedOut = fn),
  };
})();
