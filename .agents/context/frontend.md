# StudioStack Frontend Context (Read Before UI Edits)

Always read `.agents/skills/gradientdeck/SKILL.md`, `references/extend.md`, and `references/craft.md` before changing existing UI. `DESIGN.md`, `docs/brand-guidelines.md`, `.gradientdeck/decisions.md`, and `.gradientdeck/pages/workspace.md` remain binding.

## House Primitives (Beat Raw HTML & New Packages)
- **Shells:** `app/layout.tsx` -> `src/components/RootShell.tsx` -> `src/components/AppShell.tsx`, `src/components/Header.tsx`, `src/views/LogIn/AuthLayout.tsx`
- **Workspace UI (`src/components/workspace/WorkspaceUI.tsx`):** `PageHeader`, `Button`, `ButtonLink`, `Field`, `FieldError`, `Select`, `WorkspaceTabs`, `TabPanel`, `TableRegion`, `DetailPanel`, `QueueSection`, `Notice`, `LoadError`, `EmptyState`, `Skeleton`, `StatusLabel`
- **Workspace Widgets (`src/components/workspace/`):** `ConfirmDialog`, `SearchableSelect`, `Pagination`, `WorkspaceCalendar`, `ToastProvider` / `useToast`
- **Tokens & Styles:** `src/styles/tokens.css` (`--space-*` 4px scale, control heights, colors, typography, radii, motion) and `src/styles/{workspace,shell,calendar}.css`. Preserve stylesheet import order in `app/layout.tsx` and keep global CSS append-only.
- **Hooks & Helpers:** `src/components/workspace/{useUnsavedGuard,usePagination,usePickedDay}.ts`, `useAppSession` (`src/context/AppSessionContext.tsx`), `firstProblem` / `invalidProps` (`src/components/workspace/fieldCheck.ts`), `allPages` (`src/api/scoped.ts`), `errorText` (`src/api/errorText.ts`), `dateLabel` / `dateTimeLabel` / `statusLabel` / `roleLabel` (`src/format/index.ts`)
- **State, Data & Preview:** React state + `AppSessionContext`, `src/api/database.ts`, `src/api/cache.ts`, and clearly labeled browser-local adapters in `src/preview/`
- **Installed Stack Constraints:** Next.js static export with trailing slashes (`next.config.mjs`), Tailwind 4, React Icons, FullCalendar, `reactjs-popup`. Ask before adding any UI dependency.

## Never Cut (UX Contracts)
- Preserve route and authorization contracts, explicit saves, and distinct loading, empty, and error states.
- Preserve contrast, keyboard focus, reduced motion, and touch targets.
- Review responsive layouts at 1440px, 768px, and 390px.

## Frontend Verification
- Standard: `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`
- UI integration: `npm run test:integration`
