# StudioStack Documentation

This folder is the starting point for product, design, and historical StudioStack documentation.

## Start here

1. Read [product-requirements.md](product-requirements.md) for the users, pages, permissions, and workflows the product is expected to support.
2. Read [brand-guidelines.md](brand-guidelines.md) before changing colors, typography, logos, or other visual-system decisions.
3. Use [historical/README.md](historical/README.md) to find the senior-project handoffs and presentation links.

## Reference

| Document | Use it when |
| --- | --- |
| [Product requirements](product-requirements.md) | You need to understand a page, user role, workflow, or notification requirement. |
| [Brand guidelines](brand-guidelines.md) | You are designing or reviewing StudioStack interface work. |
| [Historical documentation](historical/README.md) | You need context from earlier StudioStack teams. |
| [Production workflow](production-workflow.md) | You need brief intake, review roles, calendar, attachments, decision notifications and dev deployment. |
| [Production release](production-release.md) | You are preparing a separately approved production rollout. |
| [Deployment 12](releases/2026-10-30-deployment-12.md) | You need what the October 30 UI release changed, how it was verified, and its rollback. |

## Documentation rules

- Treat the Markdown files in this folder as the maintained project reference.
- Treat the PDFs in `historical/` as source material, not a description of the current implementation.
- Keep planned work clearly labeled so it is not confused with shipped functionality.
- Update the relevant document in the same pull request when behavior, access, or design rules change.
- Never place credentials, private keys, access tokens, or local environment files in this folder.

The active application lives in the repository root.

## Database and operations

- [Database environments: Aurora dev, RDS prod](aurora-databases.md)
- [Operations and recovery runbook](operations-runbook.md)
- [Copy production into dev](dev-prod-copy.md)
- [Private database Lambda connection foundation](database-lambda-deployment.md)
- [Authenticated database API](database-api.md)
- [Organization-scoped private photo extension](private-photos.md)
- [S3 photo integration](s3-photos.md)
- [Dev-only deployment, verification and restore drill](dev-rollout.md)
- [Forensic application and business logic audit](forensic-logic-audit.md)

## Workspace and equipment

- [The Agency workspace](agency-workspace.md)
- [Production planning and equipment workflow](production-planning.md)
- [Gear station rollout and field check](gear-station.md)
- [Local preview](local-preview.md)
- [Organization/account preview](organization-preview.md)
- [Inventory QR and photo capture](inventory-capture.md)
- [Cognito login and provider readiness](login.md)
