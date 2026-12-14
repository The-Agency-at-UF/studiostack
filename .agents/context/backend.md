# StudioStack Backend & Data Invariants (Never Cut)

Read this before modifying `src/auth/`, `src/api/`, `backend/`, `infra/`, `scripts/`, or scanner/upload workflows.

## Session & Tenant Isolation
- Preserve Cognito token verification and shared-device expiry in `src/auth/{cognito,sharedDevice}.ts`.
- Preserve API identity, token issuer, client, use, expiry, subject, and scope checks in `backend/database/api.ts`.
- Require active membership and transaction-local organization context for PostgreSQL RLS in `backend/database/api-repository.ts`.
- Preserve per-action role checks and the last-active-owner guard in `backend/accounts/ownership.ts`.
- Keep IAM-only tasks in `backend/database/api-entry.ts` off the public API.

## Validation & Atomic Mutations
- Keep strict handwritten server parsing and unknown-field rejection in `backend/database/api-validation.ts` and `backend/{accounts,equipment,production}/validation.ts`.
- Preserve version checks, request IDs, receipt replay (`backend/database/receipts.ts`), and transaction locks.
- Preserve author/reviewer/ELT permissions, status transitions, and durable history in `backend/production/repository.ts`.
- Preserve booking overlap, pickup windows, custody, and partial-return accounting in `backend/equipment/repository.ts`.

## Device, Storage & Outbox Boundaries
- Preserve scan normalization, explicit operator confirmation, camera cleanup, and configured location checks (`docs/gear-station.md`, `src/components/EquipmentQrScanner.tsx`, `src/views/Equipment/useLabelInput.ts`, `backend/equipment/repository.ts`).
- Keep private S3 staging, server-side file validation, protected final writes, and authorized downloads in `backend/database/photo-storage.ts` and `backend/production/storage.ts`.
- Preserve send leases and eligibility checks in `backend/database/leased-outbox.ts` and `backend/production/outbox.ts`.

## Database Integrity
- Keep applied migrations immutable and checksum-verified (`backend/database/migrations.ts`).
- Preserve production target verification (`scripts/production-database.ts`) and the production write fence (`assertProductionWritesOpen` in `scripts/configure-production-capacity.ts`).

## Backend Verification
- Standard: `npm run lint`, `npm run typecheck`, `npm run typecheck:aws`, `npm test`
- Database / auth / storage: `npm run test:database`, `npx vitest run src/api/photo-storage.test.ts src/api/dev-auth.test.ts`, and `npm run test:database:postgres` (disposable Docker PostgreSQL 17)
