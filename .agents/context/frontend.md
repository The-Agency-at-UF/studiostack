# StudioStack Frontend Context (Read Before UI Edits)

Before changing UI, read `.agents/skills/gradientdeck/SKILL.md`, `references/extend.md` and `references/craft.md`. `DESIGN.md` is the binding design spec. Read `docs/brand-guidelines.md` only for logo or brand work.

## House Primitives (Beat Raw HTML & New Packages)
- **Shells:** `app/layout.tsx` -> `src/components/RootShell.tsx` -> `src/components/AppShell.tsx`, `src/components/Header.tsx`, `src/views/LogIn/AuthLayout.tsx`
- **Workspace UI (`src/components/workspace/WorkspaceUI.tsx`):** `PageHeader`, `Button`, `ButtonLink`, `MoreLink`, `Field`, `FieldError`, `Select`, `WorkspaceTabs`, `TabPanel`, `TableRegion`, `DetailPanel`, `QueueSection`, `Notice`, `LoadError`, `EmptyState`, `Skeleton`, `StatusLabel`
- **Workspace Widgets (`src/components/workspace/`):** `ConfirmDialog`, `SearchableSelect`, `Pagination`, `WorkspaceCalendar`, `ProductionQueues`, `TabPill`, `SwapText`, `ToastProvider` / `useToast` / `SUCCESS` (`Toast.tsx`)
- **Tabs, Panels & Motion Helpers:** `tabsPanelId` / `tabId` / `tabKeys` / `tabPanelProps` (`tabs.ts`), `revealPanel`, `closeWithExit`
- **Product Tours:** `src/components/tour/` (`TourContext.tsx`, `Spotlight.tsx`, tour definitions in `tours.ts`)
- **Tokens & Styles:** `src/styles/tokens.css` (`--space-*` 4px scale, control heights, colors, typography, radii, motion) and `src/styles/{workspace,shell,calendar}.css`. Preserve stylesheet import order in `app/layout.tsx` and keep global CSS append-only.
- **Hooks & Helpers:** `src/components/workspace/{useUnsavedGuard,usePagination,usePickedDay}.ts`, `useAppSession` (`src/context/AppSessionContext.tsx`), `firstProblem` / `invalidProps` (`src/components/workspace/fieldCheck.ts`), `allPages` (`src/api/scoped.ts`), `errorText` (`src/api/errorText.ts`), `dateLabel` / `dateTimeLabel` / `statusLabel` / `roleLabel` (`src/format/index.ts`)
- **State, Data & Preview:** React state + `AppSessionContext`, `src/api/database.ts`, `src/api/cache.ts`, and clearly labeled browser-local adapters in `src/preview/`
- **Installed Stack Constraints:** Next.js static export with trailing slashes (`next.config.mjs`), Tailwind 4, React Icons, FullCalendar, `reactjs-popup`. Ask before adding any UI dependency.

Route, authorization, state, accessibility and viewport rules live in `DESIGN.md`. Verification is in `AGENTS.md`.
