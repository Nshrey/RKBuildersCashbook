# RK Builders Cashbook — UI redesign

## Install and run

1. Back up the existing project or create a new Git branch.
2. Extract this ZIP **over the existing project root** (the folder containing `package.json`). Keep the existing `supabase/` migration and functions directory, any local server and database, and Git history. They were not part of the supplied ZIP.
3. Run `npm ci`, followed by `npm run dev`. Open the URL printed by Vite (normally http://localhost:5173).
4. For a production build run `npm run build`. Use `npm run preview` to verify the build. Vercel is configured to install with `npm ci`, build with `npm run build`, and serve `dist/`.

There is no React migration and no database migration required for these changes.

## What changed

- Responsive desktop workspace with persistent grouped navigation, mobile bottom navigation and drawer.
- Executive dashboard showing net balance, cash in, cash out and pending approvals. Cash flow uses the last six calendar months of approved entries. Expense breakdown shows all-time approved outgoing entries. Charts use only the currently accessible projects.
- Project cards, project-wise financial summary, recent payments, quick actions, modern light and dark palettes, and redesigned login and forms.
- Desktop payment ledger via Tabulator with date, time, description, project, category, payment method, author, status and amount. Includes sorting, pagination, search and column filters; approved totals update with the matching rows. Mobile keeps the existing transaction cards.
- Reports use ECharts with the existing date-range filters. Individual project/vendor/labour/material/team/approval screens share the new design tokens and responsive layout.
- Tailwind (utilities without Preflight), Lucide Static, ECharts, Tabulator, Tom Select. Searchable selectors are applied only to static lists with at least five choices. Native controls remain available elsewhere.
- Existing edit/copy/delete/approval actions and existing role checks retained. Change-request reviews remain on the dedicated approvals screen.

## Small corrections

- The old project-dashboard Open project action cleared the selected project when routing. The revised action opens the correct project.
- The Cash / Online selector's saved method now respects the active Cash button rather than relying on a select containing only online methods.
- Pending and rejected approvals are additionally filtered by accessible projects in the UI.
- Project expenditure bars no longer show a non-zero fill for zero expenditure.

## Integration and scope

`src/js/storage.js`, `src/js/config.js` and `src/js/vendor/supabase.umd.js` are unmodified from your supplied ZIP. The config contains the existing public/publishable client key; do not add any service-role or secret keys. Session behavior is unchanged except for its sign-in presentation.

The original application uses classic scripts and global inline event handlers. Vite deliberately copies those scripts as build assets rather than converting them into modules. `src/js/ui.mjs` is the separate bundled presentation layer; `src/css/redesign.css` extends the legacy stylesheet. No mock dataset is loaded by the actual app.

Vite may warn that classic scripts cannot be bundled without a module attribute. This is intentional; the build plugin copies them and the production preview is tested. Vite also warns about the combined chart/table JS bundle size. It is a performance optimisation opportunity, not a build failure.

## Test checklist

The supplied `tools/test-ui.cjs` is an isolated Playwright smoke test against the production preview using fictional records. It intercepts the storage script and blocks network requests outside the local preview origin. It never writes to live Supabase.

Run locally if desired:

```sh
npm install --no-save playwright
npx playwright install chromium
npm run build
npm run preview -- --host 127.0.0.1 --port 4173
```

In a second terminal:

```sh
node tools/test-ui.cjs
```

Checks cover dashboard totals and charts, light/dark themes, creating a mock Cash entry, desktop ledger search/filter and totals, report graphs, project drill-down, all major screen navigation, mock approval, mobile staff project restrictions and login rendering.

Actual authenticated Supabase requests, RLS/database policy behaviour and live deployment have **not** been tested or changed. Run your existing `tools/test-rules.mjs` only against a properly configured local Supabase instance. Never run it against production.

## Files to review

- `src/index.html` — Vite entry
- `src/js/app.js` — shell and redesigned views; existing app functions retained
- `src/js/session.js` — login presentation
- `src/js/ui.mjs` — icons, charts, tables, searchable dropdowns
- `src/css/styles.css` — existing styles
- `src/css/redesign.css` — updated design system
- `vite.config.mjs`, `vercel.json`, `.gitignore` — build and deployment setup
- `tools/test-ui.cjs` — isolated smoke test
