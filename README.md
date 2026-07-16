# ShiftStuff

ShiftStuff is a free, self-hosted workforce scheduling and timekeeping system for teams that need to keep their operational history. It replaces per-employee scheduling suites with unlimited local records, server-calculated labor figures, complete workflow history, and open backups.

Schedule unlimited teams and keep every timesheet forever—on infrastructure you control.

## Capabilities

- Employee directory with roles, locations, managers, rates, employment dates, contacts, lifecycle state, search, filters, sorting, details, and safe archive/restore.
- Assigned and open shifts with qualification-aware filling, publication/completion workflows, unpaid breaks, scheduled hours, and estimated labor cost.
- Manual and live clock time entries with workspace-timezone server actions, overlap protection, weekly regular/overtime allocation, approval-time rate/policy snapshots, and payroll locking.
- Time-off approval and denial with approver, decision note, decision date, and actor-attributed history.
- Recurring or date-specific availability, effective periods, and chronological validation.
- Shift-swap review that validates the offered shift, current assignee, replacement role, and manager decision before reassigning the schedule.
- Computed dashboard metrics for published/open shifts, scheduled hours, estimated labor, overtime risk, pending leave, attendance exceptions, coverage, and payroll totals.
- Full CRUD for core records, active/archived/all scopes, relation-aware detail, validation errors, responsive workbenches, and realistic replaceable seed data.
- Role-scoped JSON/CSV exports, filtered and personal timesheet exports, formula-safe CSV cells, and full-workspace JSON backup/import.
- Loopback-local administration by default, strict same-origin JSON mutations, and explicitly enabled trusted reverse-proxy employee/manager/administrator identities.
- Atomic local persistence with serialized writes and no required external credentials.

## Requirements and setup

- Node.js 24 or newer
- npm, included with Node.js

```bash
npm install
npm run dev
```

Open `http://127.0.0.1:4222`. The app binds to loopback by default. Set `HOST=0.0.0.0` only when the network boundary is intentionally protected.

## Scripts

```bash
npm run dev          # run the local server
npm start            # run the local server without watch behavior
npm run typecheck    # parse-check server, browser, scripts, and tests
npm run lint         # scan source for unfinished product markers
npm test             # run domain, API, workflow, export, and persistence tests
npm run build        # run checks and write a deployable build manifest
npm run secret-scan  # reject common key, token, private-key, and credential patterns
```

## Labor calculations

ShiftStuff treats employee hourly rates, workspace overtime policy, clock timestamps, and unpaid breaks as source data. Clients cannot set the derived fields.

1. Worked hours equal clock-out minus clock-in minus break minutes.
2. Submitted, Approved, and Locked entries are ordered by employee and clock-in time within the configured Monday- or Sunday-starting week. Draft and Rejected entries never consume the overtime threshold.
3. Hours up to `overtimeThreshold` are regular. Remaining weekly hours are overtime. Overlapping payable intervals for one employee are rejected.
4. Gross pay equals `regular hours × hourly rate + overtime hours × hourly rate × overtimeMultiplier`.
5. Scheduled shift hours use the same duration-minus-break rule. Estimated cost uses the assigned employee's current hourly rate; an unfilled open shift has no guessed rate.
6. Values are rounded to two decimals after each record allocation. When a manager approves an entry, ShiftStuff freezes its regular hours, overtime hours, hourly rate, overtime policy, gross pay, and freeze timestamp. Approved and Locked values survive later employee-rate, workspace-policy, archive, restore, import, and restart calculations.
7. The dashboard's payroll-ready total contains only Approved and Locked entries. Submitted work is shown separately as awaiting approval.

These calculations support operational review and export. Payroll administrators remain responsible for jurisdiction-specific rules, premiums, rounding policies, and final payroll authorization.

## Workflows and data integrity

- New shifts start in Draft. A shift must be assigned or explicitly open before publication. Open-shift filling requires an active employee whose role matches the required role.
- Manual time entries with both timestamps start Submitted. Draft entries can clock in with a server timestamp, clock out, move to Submitted, then be Approved and Locked. Only Draft and Rejected entries are editable; Approved and Locked payroll calculations are immutable.
- New leave and swap requests start Pending. Decisions collect the configured manager/approver evidence and write activity events.
- An approved swap updates both the request and its related shift in one serialized mutation.
- Relations can only target active records. Archiving is blocked while active dependent records still reference the target, and restoring revalidates all fields and relations.
- Removing a workspace location is blocked while active employees or shifts use it.

## Storage, backup, and migration

The default database is `data/shiftstuff.json`. It is created from replaceable sample data on the first request, written through a temporary file plus atomic rename, and excluded from version control.

Set an absolute or relative alternate path when needed:

```bash
SHIFTSTUFF_DATA=/srv/shiftstuff/workspace.json npm start
```

Use **Export workspace** for a complete schema-versioned JSON backup. Imports must match product `shiftstuff` and the current schema version. A populated backup must contain non-empty, structurally valid activity history, and every workspace, entity, lifecycle, activity, and payroll-freeze timestamp must be a strict parseable ISO timestamp. Records also pass safe-ID, active/archived relation, chronology, range, and frozen-pay validation before replacement. Existing Approved or Locked entries with a matching ID cannot have their source or frozen payroll evidence rewritten; previously unseen finalized entries must have an internally consistent frozen allocation plus corroborating approval or lock activity.

Restore never deletes durable activity already recorded by the local installation. ShiftStuff merges imported and local events by safe event ID, retains local events even when the restored record no longer exists, and appends a new actor-attributed import event. The browser requires typing `IMPORT`. Identity remains controlled by the local process or trusted proxy and is not replaced by backup contents.

Backup files are administrator-supplied data and are not cryptographically signed. Validation detects malformed structure, inconsistent calculations, and attempts to rewrite matching local finalized entries; it does not prove who authored a backup or authenticate historical values that have never existed locally. Protect exports as sensitive trusted records and verify their provenance before import.

The default JSON request limit is 100 MB, so built-in exports can grow well beyond the former 5 MB ceiling and remain restorable. Set `SHIFTSTUFF_MAX_IMPORT_MB` to an integer from 1 through 512 when a different operational ceiling is needed. Test the largest expected restore through the application before relying on a backup schedule.

Timesheet JSON/CSV downloads accept employee, status, start-date, and end-date filters. Managers and administrators can export authorized collections; employees authenticated through trusted-proxy mode can export only their own timesheet, and the server enforces that scope even if query parameters are changed.

Back up the configured data file using filesystem snapshots or the built-in workspace export. Test restoration in a separate data path before relying on a backup procedure.

## Architecture

- `server/config.js` defines product metadata, workspace fields, collection schemas, workflow declarations, metrics, and seed records.
- `server/domain.js` owns validation, CRUD, archive integrity, workflows, labor calculations, analytics, audit events, CSV formatting, and backup normalization.
- `server/store.js` provides configurable atomic JSON persistence and an in-process mutation queue.
- `server/routes.js` exposes the role-gated JSON API, configurable request limit, filtered downloads, trusted identity boundary, request-integrity checks, and security headers.
- `server/index.js` serves the responsive browser application and API with Node's built-in HTTP server.
- `public/` contains the accessible, dependency-free interface.
- `tests/` exercises domain rules, API persistence, calculations, workflows, exports, and serialized storage.

The runtime has no package dependencies. This keeps installation inspectable and enables fully offline core operation.

## Production and self-hosting guidance

### Threat model and identity modes

The default mode binds to `127.0.0.1` and treats the operating-system user who can reach that loopback service as the local administrator. This is appropriate for one trusted operator on one machine. It is not an internet authentication mechanism: do not bind to a shared interface or publish the port directly.

For a shared deployment, terminate TLS and authenticate users at a reverse proxy, then explicitly set `SHIFTSTUFF_TRUST_PROXY_AUTH=true`. The proxy must remove any client-supplied `X-ShiftStuff-*` headers and set these trusted upstream headers itself:

- `X-ShiftStuff-Actor`: display name used by the audit trail.
- `X-ShiftStuff-Role`: `employee`, `manager`, or `administrator`.
- `X-ShiftStuff-Employee-Id`: required for employees and matched to an active ShiftStuff employee.
- `X-ShiftStuff-User-Id`: optional safe external identity key.
- `X-Forwarded-Proto` and `X-Forwarded-Host`: the public origin used for same-origin enforcement.

When trusted-proxy mode is enabled, missing or invalid identity headers fail closed. Employees receive only their own employee/time/leave/availability/swap records plus assigned or open shifts; their writes are owner-scoped. Managers can operate schedules, workforce records, approvals, and authorized exports. Administrators additionally control settings and destructive imports. Proxy identity headers are ignored unless the environment flag is enabled.

All state-changing routes require `Content-Type: application/json`, reject cross-site Fetch Metadata, and reject a supplied `Origin` that does not match the effective application origin. These checks complement proxy authentication; they do not replace TLS, correct header stripping, firewalling, filesystem isolation, or backup protection. See `SECURITY.md` for the deployment checklist and trust boundaries.

Server-recorded clock and decision dates are derived with the configured IANA workspace timezone, and absolute timestamps render in that same zone. Manual `datetime-local` values retain their entered workspace calendar date. Keep the process `TZ` aligned with the workspace for duration calculations that cross a daylight-saving transition, use one workspace timezone per deployment, and review those transitions as part of payroll operations.

For multiple application writers, high concurrency, or separate worker processes, replace `server/store.js` with a transactional SQL adapter while retaining the domain and API contracts. The in-process queue prevents lost updates within one Node process but does not coordinate separate processes.

## License

MIT. See `LICENSE`.
