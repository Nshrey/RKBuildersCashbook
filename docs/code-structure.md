# Cash Book — code structure refactor

Apply this patch over the project root (where `package.json` lives). It is based on the
28 December 2026 multi-firm + Super Admin version. Commit or back up any work before
applying it. No fresh npm install, new dependencies or database migrations are needed.

## Why this change

The former `src/js/app.js` combined the shell, dialogs, all feature views, permissions,
calculator, reporting, transaction forms and an inactive Excel importer. Each feature now
has a clear home. The shell is 365 lines instead of 3,101. All active code moved into the
shell/core/features is roughly 2,505 lines rather than 3,101 (about 23% fewer bytes).

## Navigation for developers

```
src/js/
  config.js                  existing public client configuration
  storage.js                 existing Supabase I/O — unchanged
  session.js                 existing login and live updates — unchanged
  ui.mjs                     existing Vite UI enhancements — unchanged
  app.js                     shell, routes, settings, activity history
  core/
    state.js                 shared state, permissions, date/money and save helpers
    ui.js                    dialogs, passwords, toast and errors
    calculator.js            safe arithmetic
  features/
    projects.js              project details, navigation, management
    transactions.js          entry forms, photos, ledger and filters
    approvals.js             pending and change-request approvals
    dashboard.js             financial/project overview
    reports.js               financial reports and CSV/Excel exports
    vendors.js               suppliers, bills, payments and funding sources
    labour.js                workers, attendance and wages
    materials.js             stock register
    team.js                  users and project access
    firms.js                 Super Admin firm management
    tools.js                 calculators and measurements
```

The index loads core, features, shell, and finally the existing session script in that
order. Classic scripts deliberately retain the existing shared lexical bindings and inline
handlers. The Vite copy plugin now discovers these .js files recursively, so add a script
tag in `src/index.html` when introducing a new classic file and it is also copied into
`dist/`. The existing bundled `ui.mjs` continues to be a module. No extra framework,
state store, routing layer or module wrapper was introduced.

## Ponytail review / removed code (original app.js line numbers)

- L35, L92–97, L530: delete: helpers used only by the inactive importer.
- L630–668: delete: unused legacy export-row builder. Keep the active `exportDataRows()`.
- L750–765, L786–1487: delete: unreachable Excel-template/parser/import workflow that wrote only
  to browser memory and was not attached to the Supabase-backed UI. All currently accessible
  exports remain available. If Excel onboarding is requested later, retrieve the parser from
  the pre-refactor commit/archive and implement a proper server-backed import with deduplication
  and error handling instead of restoring the old local-only save code.
- Retained the safe calculation parser; replacing it with dynamic evaluation would be unsafe.
- Kept the existing RLS, approval, authentication and audit implementation unchanged.

## Validation

After applying the patch:

```cmd
npm run build
node tools/test-structure.cjs
npm run dev
```

The offline structure check loads the classic application scripts in **actual production
HTML order**, checks that the copied files match their sources, and exercises startup,
all ordinary screens, firm administration, approved totals, search/filtering, project
access, Excel export rows, safe arithmetic and mocked transaction writes across Admin,
Accountant, Manager, Staff and standalone Super Admin. It never calls live Supabase.
It can take the original app.js as an optional path to compare rendered HTML and mocked
writes directly against the old source.

The existing `tools/test-ui.cjs` remains unmodified. Browser-based smoke testing needs
a local Chromium installation, and the existing database rules tests must run only
against a disposable local Supabase instance. The production build, JavaScript syntax
checks, and offline comparison to the original application passed in the refactor
workspace; full browser rendering and live authenticated Supabase were not tested.

The Vite warnings about classic scripts and large chart/table bundle are expected as
before. No UI styles, Supabase storage code, authentication, database migrations or
live data were changed. Code-splitting third-party charts and tables, splitting the
stylesheets further, or switching to explicit ES module imports/exports can be separate
changes if needed; the goal here is a small, behaviour-preserving refactor.
