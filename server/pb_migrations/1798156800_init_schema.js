/// <reference path="../pb_data/types.d.ts" />
//
// RK Builders Cash Book: initial schema (collections + API rules).
// Matches docs/server-design.md, with these decisions from the client:
//   - Personal mode is dropped (no personal tables).
//   - Every entry by manager/staff is saved as "pending" and needs approval
//     (Cash In and Cash Out alike).
//   - Money is stored as whole paise in *_paise integer fields (Rs 1,250.50 = 125050).
//   - Admin and Accountant can edit approved entries directly (audit hooks log it).
//
// PocketBase applies this automatically on `pocketbase serve`. Written for v0.23+.

// ---- Rule building blocks (PocketBase has no macros, so they are joined here) ----
const AUTH = '@request.auth.id != "" && @request.auth.active = true';
const ADMIN = '@request.auth.role = "admin"';
const APPROVER =
  '(@request.auth.role = "admin" || @request.auth.role = "accountant")';
const MANAGER_UP =
  '(@request.auth.role = "admin" || @request.auth.role = "accountant" || @request.auth.role = "manager")';
const all = (...parts) => parts.map((p) => "(" + p + ")").join(" && ");

// Every base collection gets created/updated timestamps.
// Fields passed to new Collection() are plain objects with a "type": PocketBase drops
// Field instances (new TextField(...)) there. users.fields.add() below does take instances.
const stamps = () => [
  { type: "autodate", name: "created", onCreate: true, onUpdate: false },
  { type: "autodate", name: "updated", onCreate: true, onUpdate: true },
];

// Save a collection in two passes: first its fields (so relations and field names
// exist in the database), then its API rules, which are validated against them.
// Errors name the collection and the pass, so a failure points at the exact spot.
// Fixed collection ids, so relations never depend on reading ids back at runtime.
// "_pb_users_auth_" is the id PocketBase always gives its built-in users collection.
const USERS_ID = "_pb_users_auth_";
const IDS = {
  projects: "pbc_projects",
  parties: "pbc_parties",
  sources: "pbc_sources",
  materials: "pbc_materials",
  workers: "pbc_workers",
  transactions: "pbc_transactions",
  change_requests: "pbc_changereqs",
  bills: "pbc_bills",
  attendance: "pbc_attendance",
  stock_moves: "pbc_stockmoves",
  audit_log: "pbc_auditlog",
  settings: "pbc_settings",
};

const RULE_KEYS = [
  "listRule",
  "viewRule",
  "createRule",
  "updateRule",
  "deleteRule",
];
function saveCollection(app, def) {
  const rules = {};
  RULE_KEYS.forEach((k) => {
    rules[k] = def[k] === undefined ? null : def[k];
    delete def[k];
  });
  def.id = IDS[def.name];
  try {
    app.save(new Collection(def));
  } catch (e) {
    throw new Error(def.name + " (fields): " + e);
  }
  const saved = app.findCollectionByNameOrId(def.name);
  const missing = (def.fields || [])
    .map((f) => f.name)
    .filter((n) => !saved.fields.getByName(n));
  if (missing.length)
    throw new Error(def.name + " (fields): not saved: " + missing.join(", "));
  RULE_KEYS.forEach((k) => {
    saved[k] = rules[k];
  });
  try {
    app.save(saved);
  } catch (e) {
    throw new Error(def.name + " (rules): " + e);
  }
  return app.findCollectionByNameOrId(def.name);
}

migrate(
  (app) => {
    // ===================== users (built-in auth collection) =====================
    let users = app.findCollectionByNameOrId(USERS_ID);
    console.log("[cashbook migration] users collection id:", String(users.id));

    users.fields.add(
      new TextField({
        name: "phone",
        required: true,
        min: 10,
        max: 13,
        pattern: "^\\+?[0-9]{10,12}$",
      }),
    );
    users.fields.add(
      new SelectField({
        name: "role",
        required: true,
        maxSelect: 1,
        values: ["admin", "accountant", "manager", "staff"],
      }),
    );
    users.fields.add(new BoolField({ name: "active" }));

    const nameField = users.fields.getByName("name");
    if (nameField) nameField.required = true;
    else
      users.fields.add(
        new TextField({ name: "name", required: true, max: 100 }),
      );

    // Log in with phone number + password; email becomes optional.
    const emailField = users.fields.getByName("email");
    if (emailField) emailField.required = false;
    users.passwordAuth.enabled = true;
    users.passwordAuth.identityFields = ["phone"];
    users.indexes.push("CREATE UNIQUE INDEX idx_users_phone ON users (phone)");

    try {
      app.save(users);
    } catch (e) {
      throw new Error("users (fields): " + e);
    }

    users = app.findCollectionByNameOrId(USERS_ID);
    users.authRule = "active = true"; // deactivated people can't sign in at all
    users.listRule = AUTH;
    users.viewRule = AUTH;
    users.createRule = all(AUTH, ADMIN); // no public sign-up
    // Admin edits anyone. Others may edit their own name/password only:
    // never their role, active flag or phone (the login identity).
    users.updateRule = all(
      AUTH,
      ADMIN +
        " || (id = @request.auth.id && @request.body.role:isset = false && @request.body.active:isset = false && @request.body.phone:isset = false)",
    );
    users.deleteRule = null; // deactivate people instead, so history keeps their name
    try {
      app.save(users);
    } catch (e) {
      throw new Error("users (rules): " + e);
    }
    users = app.findCollectionByNameOrId(USERS_ID);

    // ===================== projects =====================
    const projects = saveCollection(app, {
      type: "base",
      name: "projects",
      // Admin/Accountant see all projects; others only projects they're a member of.
      listRule: all(AUTH, APPROVER + " || members.id ?= @request.auth.id"),
      viewRule: all(AUTH, APPROVER + " || members.id ?= @request.auth.id"),
      // A manager who creates a project must include themselves, or they couldn't see it.
      createRule: all(
        AUTH,
        APPROVER + " || (" + MANAGER_UP + " && members.id ?= @request.auth.id)",
      ),
      updateRule: all(AUTH, ADMIN),
      deleteRule: all(AUTH, ADMIN),
      fields: [
        { type: "text", name: "name", required: true, max: 120 },
        {
          type: "select",
          name: "kind",
          required: true,
          maxSelect: 1,
          values: ["site", "other"],
        },
        {
          type: "select",
          name: "status",
          required: true,
          maxSelect: 1,
          values: ["active", "closed"],
        },
        {
          type: "relation",
          name: "members",
          collectionId: USERS_ID,
          maxSelect: 999,
          cascadeDelete: false,
        },
        ...stamps(),
      ],
    });

    // ===================== simple lists: parties (vendors), sources, materials, workers =====================
    const listCollection = (name, fields) => {
      return saveCollection(app, {
        type: "base",
        name,
        listRule: AUTH,
        viewRule: AUTH,
        createRule: all(AUTH, MANAGER_UP),
        updateRule: all(AUTH, MANAGER_UP),
        deleteRule: all(AUTH, ADMIN),
        fields: [...fields, ...stamps()],
      });
    };

    const parties = listCollection("parties", [
      { type: "text", name: "name", required: true, max: 120 },
      {
        type: "select",
        name: "type",
        required: true,
        maxSelect: 1,
        values: ["Contractor", "Supplier", "Other"],
      },
      { type: "text", name: "phone", max: 20 },
    ]);

    const sources = listCollection("sources", [
      { type: "text", name: "name", required: true, max: 120 },
    ]);

    const materials = listCollection("materials", [
      { type: "text", name: "name", required: true, max: 120 },
      { type: "text", name: "unit", required: true, max: 30 },
    ]);

    const workers = listCollection("workers", [
      { type: "text", name: "name", required: true, max: 120 },
      {
        type: "number",
        name: "daily_wage_paise",
        required: true,
        onlyInt: true,
        min: 0,
      },
      {
        type: "relation",
        name: "project",
        collectionId: IDS.projects,
        maxSelect: 1,
        cascadeDelete: false,
      },
      { type: "bool", name: "active" },
    ]);

    // ===================== transactions =====================
    const SEES_PROJECT =
      APPROVER + " || project.members.id ?= @request.auth.id";
    const transactions = saveCollection(app, {
      type: "base",
      name: "transactions",
      listRule: all(AUTH, SEES_PROJECT),
      viewRule: all(AUTH, SEES_PROJECT),
      // Approvers may add approved entries. Everyone else: only in their own projects,
      // only as "pending", and they can't fill in the approval fields themselves.
      createRule: all(
        AUTH,
        "created_by = @request.auth.id",
        APPROVER +
          ' || (project.members.id ?= @request.auth.id && status = "pending" && @request.body.decided_by:isset = false && @request.body.decided_at:isset = false)',
      ),
      // Staff/managers change entries through change_requests instead.
      updateRule: all(AUTH, APPROVER),
      deleteRule: all(AUTH, APPROVER),
      fields: [
        {
          type: "relation",
          name: "project",
          required: true,
          collectionId: IDS.projects,
          maxSelect: 1,
          cascadeDelete: false,
        },
        {
          type: "select",
          name: "type",
          required: true,
          maxSelect: 1,
          values: ["in", "out"],
        },
        {
          type: "number",
          name: "amount_paise",
          required: true,
          onlyInt: true,
          min: 1,
        },
        { type: "date", name: "date", required: true },
        {
          type: "text",
          name: "time",
          max: 5,
          pattern: "^([01][0-9]|2[0-3]):[0-5][0-9]$",
        },
        { type: "text", name: "note", max: 500 },
        { type: "text", name: "category", max: 120 },
        {
          type: "select",
          name: "mode",
          maxSelect: 1,
          values: ["Cash", "UPI", "Bank", "Cheque"],
        },
        {
          type: "relation",
          name: "party",
          collectionId: IDS.parties,
          maxSelect: 1,
          cascadeDelete: false,
        },
        {
          type: "relation",
          name: "source",
          collectionId: IDS.sources,
          maxSelect: 1,
          cascadeDelete: false,
        },
        {
          type: "file",
          name: "bill_photo",
          maxSelect: 1,
          maxSize: 3 * 1024 * 1024,
          protected: true,
          mimeTypes: ["image/jpeg", "image/png", "image/webp"],
          thumbs: ["120x120", "600x0"],
        },
        {
          type: "select",
          name: "status",
          required: true,
          maxSelect: 1,
          values: ["pending", "approved", "rejected"],
        },
        {
          type: "relation",
          name: "created_by",
          required: true,
          collectionId: USERS_ID,
          maxSelect: 1,
          cascadeDelete: false,
        },
        {
          type: "relation",
          name: "decided_by",
          collectionId: USERS_ID,
          maxSelect: 1,
          cascadeDelete: false,
        },
        { type: "date", name: "decided_at" },
        ...stamps(),
      ],
      indexes: [
        "CREATE INDEX idx_tx_project_date ON transactions (project, date)",
        "CREATE INDEX idx_tx_status ON transactions (status)",
      ],
    });

    // ===================== change_requests =====================
    const changeRequests = saveCollection(app, {
      type: "base",
      name: "change_requests",
      listRule: all(AUTH, APPROVER + " || requested_by = @request.auth.id"),
      viewRule: all(AUTH, APPROVER + " || requested_by = @request.auth.id"),
      createRule: all(
        AUTH,
        "requested_by = @request.auth.id",
        'status = "pending"',
        "@request.body.decided_by:isset = false",
        APPROVER + " || transaction.project.members.id ?= @request.auth.id",
      ),
      updateRule: all(AUTH, APPROVER),
      deleteRule: all(AUTH, ADMIN),
      fields: [
        {
          type: "relation",
          name: "transaction",
          required: true,
          collectionId: IDS.transactions,
          maxSelect: 1,
          cascadeDelete: true,
        },
        {
          type: "select",
          name: "action",
          required: true,
          maxSelect: 1,
          values: ["edit", "delete"],
        },
        { type: "json", name: "proposed", maxSize: 20000 },
        {
          type: "relation",
          name: "requested_by",
          required: true,
          collectionId: USERS_ID,
          maxSelect: 1,
          cascadeDelete: false,
        },
        {
          type: "select",
          name: "status",
          required: true,
          maxSelect: 1,
          values: ["pending", "approved", "declined"],
        },
        {
          type: "relation",
          name: "decided_by",
          collectionId: USERS_ID,
          maxSelect: 1,
          cascadeDelete: false,
        },
        { type: "date", name: "decided_at" },
        ...stamps(),
      ],
    });

    // ===================== bills (vendor bills) =====================
    const bills = saveCollection(app, {
      type: "base",
      name: "bills",
      listRule: all(AUTH, SEES_PROJECT),
      viewRule: all(AUTH, SEES_PROJECT),
      createRule: all(
        AUTH,
        MANAGER_UP,
        "created_by = @request.auth.id",
        SEES_PROJECT,
      ),
      updateRule: all(AUTH, APPROVER),
      deleteRule: all(AUTH, ADMIN),
      fields: [
        {
          type: "relation",
          name: "party",
          required: true,
          collectionId: IDS.parties,
          maxSelect: 1,
          cascadeDelete: false,
        },
        {
          type: "relation",
          name: "project",
          required: true,
          collectionId: IDS.projects,
          maxSelect: 1,
          cascadeDelete: false,
        },
        {
          type: "number",
          name: "amount_paise",
          required: true,
          onlyInt: true,
          min: 1,
        },
        { type: "text", name: "note", max: 500 },
        { type: "date", name: "date", required: true },
        {
          type: "relation",
          name: "created_by",
          required: true,
          collectionId: USERS_ID,
          maxSelect: 1,
          cascadeDelete: false,
        },
        ...stamps(),
      ],
    });

    // ===================== attendance =====================
    const attendance = saveCollection(app, {
      type: "base",
      name: "attendance",
      listRule: AUTH,
      viewRule: AUTH,
      createRule: all(AUTH, MANAGER_UP, "marked_by = @request.auth.id"),
      updateRule: all(AUTH, MANAGER_UP),
      deleteRule: all(AUTH, MANAGER_UP),
      fields: [
        {
          type: "relation",
          name: "worker",
          required: true,
          collectionId: IDS.workers,
          maxSelect: 1,
          cascadeDelete: true,
        },
        { type: "date", name: "date", required: true },
        {
          type: "select",
          name: "mark",
          required: true,
          maxSelect: 1,
          values: ["P", "A", "H", "OT"],
        },
        {
          type: "relation",
          name: "marked_by",
          required: true,
          collectionId: USERS_ID,
          maxSelect: 1,
          cascadeDelete: false,
        },
        ...stamps(),
      ],
      // One mark per worker per day.
      indexes: [
        "CREATE UNIQUE INDEX idx_attendance_worker_date ON attendance (worker, date)",
      ],
    });

    // ===================== stock_moves =====================
    const SEES_OPTIONAL_PROJECT =
      APPROVER + ' || project = "" || project.members.id ?= @request.auth.id';
    const stockMoves = saveCollection(app, {
      type: "base",
      name: "stock_moves",
      listRule: all(AUTH, SEES_OPTIONAL_PROJECT),
      viewRule: all(AUTH, SEES_OPTIONAL_PROJECT),
      createRule: all(
        AUTH,
        MANAGER_UP,
        "created_by = @request.auth.id",
        SEES_OPTIONAL_PROJECT,
      ),
      updateRule: all(AUTH, APPROVER),
      deleteRule: all(AUTH, ADMIN),
      fields: [
        {
          type: "relation",
          name: "material",
          required: true,
          collectionId: IDS.materials,
          maxSelect: 1,
          cascadeDelete: true,
        },
        {
          type: "relation",
          name: "project",
          collectionId: IDS.projects,
          maxSelect: 1,
          cascadeDelete: false,
        },
        {
          type: "select",
          name: "kind",
          required: true,
          maxSelect: 1,
          values: ["in", "out"],
        },
        { type: "number", name: "qty", required: true, min: 0.001 },
        { type: "text", name: "note", max: 500 },
        { type: "date", name: "date", required: true },
        {
          type: "relation",
          name: "created_by",
          required: true,
          collectionId: USERS_ID,
          maxSelect: 1,
          cascadeDelete: false,
        },
        ...stamps(),
      ],
    });

    // ===================== audit_log (written only by server hooks) =====================
    const auditLog = saveCollection(app, {
      type: "base",
      name: "audit_log",
      listRule: all(AUTH, ADMIN),
      viewRule: all(AUTH, ADMIN),
      createRule: null, // nobody through the API, not even Admin; hooks write it
      updateRule: null,
      deleteRule: null,
      fields: [
        {
          type: "relation",
          name: "user",
          collectionId: USERS_ID,
          maxSelect: 1,
          cascadeDelete: false,
        },
        { type: "text", name: "collection_name", required: true, max: 60 },
        { type: "text", name: "record_id", required: true, max: 30 },
        {
          type: "select",
          name: "action",
          required: true,
          maxSelect: 1,
          values: ["create", "update", "delete"],
        },
        { type: "json", name: "before", maxSize: 100000 },
        { type: "json", name: "after", maxSize: 100000 },
        ...stamps(),
      ],
      indexes: [
        "CREATE INDEX idx_audit_record ON audit_log (collection_name, record_id)",
      ],
    });

    // ===================== settings (one record) =====================
    const settings = saveCollection(app, {
      type: "base",
      name: "settings",
      listRule: AUTH,
      viewRule: AUTH,
      createRule: null,
      updateRule: all(AUTH, ADMIN),
      deleteRule: null,
      fields: [
        { type: "text", name: "business_name", required: true, max: 120 },
        { type: "text", name: "currency", required: true, max: 3 },
        ...stamps(),
      ],
    });

    const settingsRecord = new Record(settings);
    settingsRecord.set("business_name", "RK Builders");
    settingsRecord.set("currency", "INR");
    app.save(settingsRecord);
  },
  (app) => {
    // ---- Undo: drop collections in reverse dependency order, then the user fields ----
    const drop = (name) => {
      try {
        app.delete(app.findCollectionByNameOrId(name));
      } catch (e) {
        /* already gone */
      }
    };
    [
      "settings",
      "audit_log",
      "stock_moves",
      "attendance",
      "bills",
      "change_requests",
      "transactions",
      "workers",
      "materials",
      "sources",
      "parties",
      "projects",
    ].forEach(drop);

    const users = app.findCollectionByNameOrId(USERS_ID);
    ["phone", "role", "active"].forEach((f) => users.fields.removeByName(f));
    users.indexes = users.indexes.filter((i) => !i.includes("idx_users_phone"));
    users.passwordAuth.identityFields = ["email"];
    const emailField = users.fields.getByName("email");
    if (emailField) emailField.required = true;
    users.authRule = "";
    users.listRule = "id = @request.auth.id";
    users.viewRule = "id = @request.auth.id";
    users.createRule = "";
    users.updateRule = "id = @request.auth.id";
    users.deleteRule = "id = @request.auth.id";
    app.save(users);
  },
);
