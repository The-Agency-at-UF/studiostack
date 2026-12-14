# StudioStack Known Drift (Do Not Copy; Consolidate When Touched)

Read this before refactoring, cleaning up, or editing any of the listed modules. Do not fold unrelated cleanup into feature PRs unless scoped for it—keep PRs focused per `AGENTS.md`.

- **Raw buttons styled as house buttons:** `src/views/Accounts/{Administration,CheckInArea,JoinMethods}.tsx` hand-apply `ws-button-primary`. Replace with `Button` from `src/components/workspace/WorkspaceUI.tsx` when editing those views.
- **Hardcoded spacing and control sizes:** `src/views/Production/Production.css` (`42px 36px 80px` padding, `40px` buttons) and `src/views/Accounts/Administration.css` (raw input/button padding). Never copy these; use `src/styles/tokens.css`.
- **Parallel unsaved-edit handlers:** `src/views/Production/Production.tsx` owns a custom `beforeunload` handler while `src/views/Equipment/{Inventory,Reservations}.tsx` use `useUnsavedGuard`. Use `useUnsavedGuard` for new code; preserve Production's draft recovery if consolidating.
- **Duplicated overdue predicate:** Reuse `isOverdue` in `src/equipment/reservationPolicy.ts` instead of duplicating `isOverdueReservation` (`src/views/Equipment/useOverdueReservations.ts`).
- **Cache key drift:** `src/views/Equipment/Calendar.tsx` reads unsuffixed `dashboard:${org}`, while `src/views/Equipment/Dashboard.tsx` writes suffixed keys (`dashboard:${org}:items`, `:bookings`). Standardize on one contract when touching either file.

## Deferred-Work Marker
Mark deliberate shortcuts that have a known ceiling with `shortcut: <limit>, <when to upgrade>` so `/ponytail-debt` tracks them cleanly.
