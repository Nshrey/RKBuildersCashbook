# Compact ledger update

Apply on top of the 27 December 2026 RK Builders UI redesign. Extract the archive into the existing project root, allowing the four included source/test files to overwrite their previous versions. It does not replace the whole repository.

## Changes
- Project detail and Payments use a single approved totals summary above the search and period filters. Totals update on search, period selection and desktop table column filtering.
- The entry action sits alongside search instead of floating over transaction rows.
- Mobile: flat date-grouped register, date appears once per group, amount and title aligned, compact metadata, Edit/Copy/Delete/Bill under the ellipsis menu. Existing pending approvals and approval buttons stay visible where applicable.
- Desktop: tighter table cells; optional columns collapse closed by default and a +/- toggle reveals them. Date is compact, full date is available via tooltip. Footer controls are more compact.
- Project team and deletion controls remain available.

## Verify locally
Run `npm run dev` or `npm run build` followed by `npm run preview`. No dependency or backend changes are needed. The included previous UI smoke test now covers the revised layout using fictional transactions and a network-blocked mock storage route. No live Supabase or Vercel deployment was changed.

Commit the three source files and the optional updated test/docs after checking locally. Push to the existing `supabase` branch to trigger your configured Vercel deployment.
