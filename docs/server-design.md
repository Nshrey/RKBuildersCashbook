# RK Builders Cash Book: server design (draft v1)

Status: **draft for review**, nothing built yet.
Backend: **PocketBase** (rules syntax below is for v0.23 or later).

## 1. Decisions so far

| Question | Decision |
|---|---|
| Devices | Every team member uses their own phone |
| Connectivity | 4G usually works on site, so the app is **online-first** |
| Login | Phone number + password, one account per person |
| Businesses | One business (RK Builders); no multi-business on the server |
| Where it runs | Windows laptop for development, then the Raspberry Pi, reached via Tailscale or Cloudflare Tunnel |

What goes away from the current app: PINs, the "switch user" screen, the business registry, the activity log stored on the phone, and full-data backups on the phone. The server replaces all of them.

## 2. Core principle

**The server decides who can see and change what.** The app only hides buttons for convenience. Every permission below is a PocketBase API rule, so a modified app or a direct API call can't get around it.

## 3. Roles

| Role | Can do |
|---|---|
| **admin** | Everything: team, projects, settings, approvals, delete, audit log |
| **accountant** | Approve or reject entries, edit and delete entries directly, see all projects |
| **manager** | Add projects, vendors, workers and materials; mark attendance; add entries (they need approval) |
| **staff** | Add entries in assigned projects only (they need approval) |

Admin and accountant see every project. Manager and staff see only the projects they're assigned to.

## 4. Collections (tables)

PocketBase adds `id`, `created` and `updated` to every record automatically.

### users (auth collection)
| Field | Type | Notes |
|---|---|---|
| phone | text, unique, required | Login identity (set as the identity field instead of email) |
| name | text, required | |
| role | select: admin, accountant, manager, staff | |
| active | bool | Off = can't log in (keeps history; never delete people) |

### projects
| Field | Type | Notes |
|---|---|---|
| name | text, required | |
| kind | select: site, other | |
| status | select: active, closed | Closed projects stay readable |
| members | relation → users (multiple) | Replaces `projectIds` on each member |

### transactions
| Field | Type | Notes |
|---|---|---|
| project | relation → projects, required | |
| type | select: in, out | |
| amount | number, > 0 | Store rupees with 2 decimals (or paise as integer; see open question 4) |
| date | date | |
| time | text (HH:MM) | |
| note, category | text | |
| mode | select: Cash, UPI, Bank, Cheque | |
| party | relation → parties, optional | |
| source | relation → sources, optional | |
| bill_photo | file (image, max ~2 MB, thumbnails) | Real file, not base64 text |
| status | select: pending, approved, rejected | |
| created_by | relation → users | Must equal the logged-in user |
| decided_by | relation → users | Who approved or rejected |
| decided_at | date | |

### change_requests
Staff can't edit or delete entries directly; they ask.

| Field | Type | Notes |
|---|---|---|
| transaction | relation → transactions | |
| action | select: edit, delete | |
| proposed | json | The new values, for edits |
| requested_by | relation → users | |
| status | select: pending, approved, declined | |
| decided_by, decided_at | relation, date | |

### parties (vendors)
`name`, `type` (Contractor, Supplier, Other), `phone` (optional)

### bills
`party` → parties, `project` → projects, `amount`, `note`, `date`, `created_by` → users

### sources
`name`

### workers
`name`, `daily_wage`, `project` → projects (optional), `active`

### attendance
`worker` → workers, `date`, `mark` (P, A, H, OT), `marked_by` → users.
Unique index on (worker, date), so a worker can't be marked twice for one day.

### materials
`name`, `unit`

### stock_moves
`material` → materials, `project` → projects (optional), `kind` (in, out), `qty`, `note`, `date`, `created_by` → users

### audit_log
`at`, `user` → users, `collection`, `record_id`, `action` (create, update, delete), `before` (json), `after` (json).
Written **only by server hooks** (`pb_hooks`), never by the app.

### settings (single record)
`business_name`, `currency`, `staff_cash_in_needs_approval` (bool)

## 5. API rules

Shorthand used below (PocketBase has no macros, so paste the full expression into each rule):

- `AUTH` = `@request.auth.id != "" && @request.auth.active = true`
- `ADMIN` = `@request.auth.role = "admin"`
- `APPROVER` = `(@request.auth.role = "admin" || @request.auth.role = "accountant")`
- `MANAGER_UP` = `@request.auth.role != "staff"`

| Collection | List / View | Create | Update | Delete |
|---|---|---|---|---|
| users | AUTH | ADMIN | ADMIN, or own record without changing role/active (below) | nobody (deactivate instead) |
| projects | AUTH && (APPROVER \|\| members.id ?= @request.auth.id) | AUTH && MANAGER_UP | ADMIN | ADMIN |
| transactions | AUTH && (APPROVER \|\| project.members.id ?= @request.auth.id) | see below | AUTH && APPROVER | AUTH && APPROVER |
| change_requests | AUTH && (APPROVER \|\| requested_by = @request.auth.id) | AUTH && transaction.project.members.id ?= @request.auth.id && @request.body.requested_by = @request.auth.id | AUTH && APPROVER | ADMIN |
| parties, sources, materials, workers | AUTH | AUTH && MANAGER_UP | AUTH && MANAGER_UP | ADMIN |
| bills, stock_moves | AUTH (filtered by project the same way as transactions) | AUTH && MANAGER_UP | AUTH && APPROVER | ADMIN |
| attendance | AUTH | AUTH && MANAGER_UP | AUTH && MANAGER_UP | AUTH && MANAGER_UP |
| audit_log | AUTH && ADMIN | nobody | nobody | nobody |
| settings | AUTH | nobody | ADMIN | nobody |

"nobody" = leave the rule empty and locked (`null`); hooks can still write.

**transactions create rule**

```
@request.auth.id != "" && @request.auth.active = true
&& @request.body.created_by = @request.auth.id
&& (
  @request.auth.role = "admin" || @request.auth.role = "accountant"
  || (@request.body.project.members.id ?= @request.auth.id && @request.body.status = "pending")
)
```

Approvers can add approved entries. Everyone else can only add **pending** entries, and only in their own projects. This also fixes the old "staff Cash In goes straight through" issue. If you'd rather let staff Cash In through, that becomes a server hook that reads `settings.staff_cash_in_needs_approval`.

**users update rule** (people can change their own name and password but not promote themselves)

```
@request.auth.role = "admin"
|| (id = @request.auth.id && @request.body.role:isset = false && @request.body.active:isset = false)
```

**Public sign-up is off**: only the admin creates accounts (users create rule = ADMIN).

## 6. Server hooks (pb_hooks, JavaScript)

1. **Audit log**: after every create, update and delete on transactions, projects, users, parties, bills, attendance and stock_moves, write an `audit_log` row with before and after. Skip `bill_photo` contents.
2. **Approve a change request**: when a change_request is set to approved, apply the edit (or delete the transaction) in the same database transaction, and set `decided_by` and `decided_at`.
3. **Stamp approvals**: when a transaction's status changes, set `decided_by` to the current user and `decided_at` to now, ignoring whatever the app sent.
4. **No stock below zero**: reject a `stock_moves` "out" that's bigger than the current stock.

## 7. How the app talks to the server

- Add the PocketBase JS SDK (one file, `js/vendor/pocketbase.umd.js`).
- New `js/storage.js` holds **all** server calls: `listTransactions(projectId)`, `addTransaction(data)`, `approve(id)`, and so on. Screens never call PocketBase directly.
- **Realtime**: subscribe to `transactions` and `change_requests`, so the Approvals badge updates instantly on the admin's phone.
- **Offline behaviour (v1)**: online-first. If the connection drops, show a clear "Offline, not saved" banner and keep the unsaved form. Queue-and-sync is a later phase, only if 4G turns out worse than expected.
- **Login screen**: phone + password, with the session remembered on the device. The 5-minute auto-lock becomes optional; logging out clears the session.

## 8. Moving existing data

A one-time script (`tools/import-backup.js`, run on the laptop):

1. Read the current app's full backup JSON.
2. Create users. The admin supplies a phone number and temporary password for each team member; old PINs are not imported.
3. Create projects (old `projectIds` become `members`), parties, sources, workers, materials.
4. Create transactions (pending stays pending, the rest become approved), bills, attendance and stock moves.
5. Upload bill photos from base64 as real files.
6. Print a reconciliation: per-project In, Out and balance from the old data versus the server. **They must match before you switch over.**

## 9. Backups and running it

- PocketBase's built-in **scheduled backups** (Settings → Backups): nightly, keep 14.
- Copy backups off the Pi nightly (Google Drive or another machine). The Pi must never be the only copy.
- Run the Pi on a UPS or power bank, and keep data on the USB drive (ideally an SSD).
- Reach it from phones via **Tailscale** (private) or **Cloudflare Tunnel** (public HTTPS link). No router port-forwarding.

## 10. Build order

1. PocketBase on the laptop, collections and rules created, test users for each role.
2. Prove the rules with a small script: staff can't see an unassigned project, can't add an approved entry, can't change their own role. **Don't skip this.**
3. Hooks: audit log and change-request approval.
4. `storage.js` and the login screen; switch projects and transactions over first.
5. Approvals, vendors and bills, then labour, materials and reports.
6. Import script and reconciliation with the real backup.
7. Move to the Pi, set up backups and Tailscale, run in parallel with the old app for a week.

## 11. Open questions (decide before step 1)

1. **Personal mode**: keep it on the phone only (not on the server), move it to the server per user, or drop it from this app?
2. **Staff Cash In**: needs approval (recommended) or goes straight through?
3. **Edits by approvers**: can admin and accountant edit an *approved* entry directly, or should every change after approval go through a change request so there's always a second person?
4. **Money storage**: rupees with decimals (simple) or whole paise as integers (no rounding surprises)? Paise is safer for accounting.
5. **Closing projects**: should closed projects block new entries?
6. **Who splits the work**: for example, one person takes collections, rules and the import script; the other takes the login screen and `storage.js`.
