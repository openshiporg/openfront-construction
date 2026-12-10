# Agent rules

- NEVER build outbox, texting/email notification machinery, cron, worker services, or setInterval/setTimeout loops (including `instrumentation.ts`) into this Openfront.
- Time-based state is computed on read, advanced idempotently on the request that touches it, or advanced by a staff button.
- External events go only through Openfront Commerce webhooks (`~/Code/openfronts/openfront/features/webhooks`). Reports are Export buttons; invites are copyable links.

# Where things live

- **Records (models):** `features/keystone/models/*.ts`, registered in `models/index.ts`. One file per area: `core.ts` (company, memberships, project), `crm.ts` and `service-requests.ts` (leads, quote requests), `preconstruction.ts`, `contracts.ts`, `financials.ts`, `procurement.ts`, `execution.ts` (RFIs, schedule, daily logs, labor), `safety.ts`, `billing.ts` (claims, payments, reversals), `governance.ts` (approvals, audit). `docs/schema-map.md` lists every model.
- **Who may see and change what:** `features/keystone/access.ts`. Company authority needs a staff role (`canAccessDashboard`); a client, designer or subcontractor only ever has authority on the projects they are a member of. Roles and their permissions are created in `features/keystone/mutations/onboarding.ts`.
- **Status rules:** `features/keystone/domain/lifecycle.ts` (which status can follow which), `lifecycle-prerequisites.ts` (what must be true first), `mutations/lifecycle.ts` (what a status change posts, e.g. a posted change order raises the contract value).
- **Actions (commands):** every staff action is one GraphQL mutation that goes through `executeProjectCommand` in `features/keystone/mutations/construction.ts`. It checks permission, makes the action safe to repeat, runs in one transaction and writes the audit record. Actions live in `mutations/construction.ts` and `mutations/workflows.ts`; money in `mutations/payments.ts`; quote to deposit to booked in `mutations/customer-requests.ts` and `mutations/request-booking.ts`.
- **Project pages (staff):** `features/platform/projects/`. Queue rows come from `specs` in `features/keystone/queries/construction.ts`; the forms under "Record" come from `components/WorkflowPanel.tsx`; pages are `app/dashboard/(admin)/platform/projects/[projectId]/<tab>/page.tsx`.
- **Client portal:** `features/portal/` and `app/portal/`. What an outside participant may see is the allowlist `externalSafeListKeys` in `queries/construction.ts`; the client's own contract, bills and schedule come from `constructionOwnerSummary` in `mutations/payments.ts`.
- **Public site and quote request:** `features/storefront/`, with routes directly under `app/` (`services`, `start-a-project`, `estimate`, `account`, `requests`).
- **Integrations:** adapters in `features/integrations/payment/` (Stripe, PayPal, manual) and `features/integrations/storage/` (S3). A provider row names the adapter function; product code calls `features/keystone/utils/paymentProviderAdapter.ts`, never a provider SDK directly.

# Adding a staff action, the way existing ones are built

Example to copy: `recordLaborTime`.

1. Write the resolver in `features/keystone/mutations/workflows.ts` using `executeProjectCommand` (`beforeCreate` for locked checks, `afterCreate` for rollups in the same transaction).
2. Register it in `features/keystone/mutations/index.ts` (import, the `extend type Mutation` line, and the resolver map).
3. Give it a permission in `commandPermissions` and add it to its tab in `toolCommands`, both in `features/keystone/queries/construction.ts`.
4. Add it to the allowed list in `features/platform/projects/actions.ts` and describe its form in `features/platform/projects/components/WorkflowPanel.tsx`.
5. If it should appear in a queue or report, add a row to `specs` in `queries/construction.ts`.
6. Add a test in `tests/security/` and run the checks below.

A new field or model also needs a migration: `npm run migrate:gen` against a scratch database, then commit `schema.prisma`, `schema.graphql` and the new folder in `migrations/`.

# Run and check

- `npm run dev` builds the schema, applies migrations and starts the app. It needs `DATABASE_URL` and `SESSION_SECRET` in `.env` (see Setup in `README.md`).
- `npx tsc --noEmit -p .` and `npm test` must pass before a push. `npm run build` regenerates `schema.graphql`; commit it when it changes.
- Money is stored as whole minor units (`…Minor` BigInt fields) with a `currencyCode` on the project. Monetary actions currently refuse non-USD projects; the guard is the "non-USD projects" check in the mutations, and lifting it is the place to start for another currency.
- Each staff page makes several GraphQL calls back into the same app (`features/dashboard/lib/keystoneClient.ts`). Keep shared layouts light: the dashboard layout loads navigation lists only, and record field definitions load in `app/dashboard/(admin)/[listKey]/layout.tsx`.
