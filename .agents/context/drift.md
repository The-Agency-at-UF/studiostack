# StudioStack Known Drift (Do Not Copy)

In feature PRs, never copy these patterns, and leave existing instances alone. Fix them only in a separate cleanup PR.

- **Raw buttons styled as house buttons:** `src/views/Accounts/{Administration,CheckInArea,JoinMethods}.tsx` hand-apply `ws-button-primary`. The fix is `Button` from `src/components/workspace/WorkspaceUI.tsx`.
- **Hardcoded spacing and control sizes:** `src/views/Production/Production.css` (`42px 36px 80px` padding, `40px` buttons) and `src/views/Accounts/Administration.css` (raw input/button padding). Never copy these; use `src/styles/tokens.css`.
- **Parallel unsaved-edit handlers:** `src/views/Production/Production.tsx` owns a custom `beforeunload` handler while `src/views/Equipment/{Inventory,Reservations}.tsx` use `useUnsavedGuard`. Use `useUnsavedGuard` for new code; preserve Production's draft recovery if consolidating.
- **Duplicated overdue predicate:** Reuse `isOverdue` in `src/equipment/reservationPolicy.ts` instead of duplicating `isOverdueReservation` (`src/views/Equipment/useOverdueReservations.ts`).
- **Cache key drift:** `src/views/Equipment/Calendar.tsx` reads unsuffixed `dashboard:${org}`, while `src/views/Equipment/Dashboard.tsx` writes suffixed keys (`dashboard:${org}:items`, `:bookings`). The fix is one key contract for both.
