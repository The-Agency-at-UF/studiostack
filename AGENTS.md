# Pull request scope

- Keep each pull request focused on one feature or a necessary supporting change.
- Prefer a few hundred meaningful changed lines. Keep generated files and lockfile changes tied to the feature that needs them.
- Split separately reviewable schema, API, interface, calendar, attachment, notification, and deployment work into focused pull requests.
- Use stacked pull requests for dependencies. Explain the base branch, review/merge order, scope, and validation in each description.
- Keep every intermediate branch buildable and tested. Preserve behavior when reorganizing an existing change.
- Do not automatically request Copilot reviews. Request an automated reviewer only when the user explicitly asks.

# Attribution

- Do not add AI agents (Claude, Codex, Copilot, or others) as co-authors. Omit `Co-Authored-By` trailers for agents from commit messages.
- Do not add "Generated with" footers or other agent attribution lines to pull request descriptions, comments, or reviews.

## Scoped Engineering Context (Load Only What Matches the Task)

Use existing house primitives and repository invariants before writing new abstractions, raw HTML controls, or adding dependencies. To keep session context lean, read only the relevant reference file(s) before editing:

- **Frontend / UI / CSS (`app/`, `src/components/`, `src/views/`, `src/styles/`):** Read `.agents/context/frontend.md`. For design work use the project's gradientdeck skill, not `impeccable` (its documenter rewrites `DESIGN.md`).
- **Auth / API / Backend / DB / Scanner / Storage (`src/auth/`, `src/api/`, `backend/`, `infra/`, `scripts/`):** Read `.agents/context/backend.md`.
- **Refactors, cleanup passes, or touching Accounts/Production/Equipment views:** Read `.agents/context/drift.md`.

Standard verification before finishing (matches CI): `npm run lint`, `npm run typecheck`, `npm run typecheck:aws`, `npm test` (includes integration and database tests), `npm run build`. For SQL/RLS/storage/auth changes, also run the extra check in `.agents/context/backend.md`.
