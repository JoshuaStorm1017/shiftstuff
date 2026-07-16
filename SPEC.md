# ShiftStuff product specification

## Product position

ShiftStuff is a free, self-hosted alternative to Deputy, Homebase, When I Work, and similar workforce scheduling and timekeeping products.

Commercial workforce tools commonly charge per employee or location, cap historical timesheet retention or exports, and make account cancellation a deadline for retrieving operational records. Schedules, availability, worked time, leave, attendance exceptions, and payroll-ready records should remain available without an active subscription.

**Anti-lock-in headline: Schedule unlimited teams and keep every timesheet forever—on infrastructure you control.**

## Users and exact workflows

### Scheduler / manager

1. Configure the organization, locations, week start, overtime threshold, time-zone policy, and approval rules.
2. Create and maintain employees with role, location, manager, hourly rate, employment status, start/end dates, and contact details.
3. Create shifts with location, role, assignee or open-shift state, start/end timestamps, unpaid break, status, notes, and labor-cost estimate.
4. Publish scheduled shifts, fill open shifts, record swaps, and review coverage, hours, overtime risk, open shifts, and estimated labor cost.
5. Approve or deny time-off requests and keep actor-attributed decisions in the audit history.

### Employee

1. Inspect upcoming assigned/open shifts and recorded availability.
2. Clock in and out with server-recorded timestamps or submit a manual time entry with notes.
3. Request time off, offer a shift, or request a swap; inspect approval state.
4. Export personal timesheet data in open format.

### Payroll / administrator

1. Review time entries by employee, location, status, and pay period.
2. Calculate regular, overtime, break, exception, and gross-pay figures from stored entries and employee rates.
3. Approve time entries, lock payroll-ready records, and export CSV/JSON without retention limits.
4. Maintain workspace settings, full backups, and complete activity history.

## Data model

- `session`: local user ID, display name, and role.
- `workspace`: organization, locations, week start, timezone, overtime threshold, approval policy, timestamps.
- `employees`: ID, name, email, phone, role, location, manager, hourly rate, status, start date, end date, timestamps, archive state.
- `shifts`: ID, title, location, required role, employee relation, open flag, start/end timestamp, unpaid break minutes, status, estimated hours/cost, notes, timestamps, archive state.
- `timeEntries`: ID, employee relation, shift relation, work date, clock-in/out timestamps, break minutes, regular hours, overtime hours, gross pay, approval-time rate/threshold/multiplier snapshots, calculation freeze timestamp, status, exception, notes, timestamps, archive state.
- `timeOffRequests`: ID, employee relation, leave type, start/end date, hours, status, approver, reason, decision note, decided date, timestamps, archive state.
- `availability`: ID, employee relation, weekday/date, start/end time, availability type, effective start/end, notes, timestamps, archive state.
- `swapRequests`: ID, shift relation, offered by relation, requested employee relation, status, reason, manager, decision note, timestamps, archive state.
- `activity`: actor, action, entity type, entity ID, metadata, created timestamp.

Relations must reference active records. End times must follow start times; breaks, rates, and hours cannot be negative; percentages and derived pay are server-computed where applicable.

## Must-have screens

- Workforce dashboard with computed published/open shifts, scheduled hours, estimated labor cost, overtime risk, pending leave, and attendance exceptions.
- Employee directory with search, filters, sorting, details, edit, archive, and restore.
- Schedule/shift workbench with open-shift and publication workflows.
- Timesheet workbench with clock/manual entry, calculation detail, approval, and payroll-ready exports.
- Time-off, availability, and swap-request workbenches.
- Activity history, settings, complete backup/restore, and collection exports.
- Useful loading, empty, validation, and error states on 1280px desktop and 390px mobile layouts.

## Local and self-hosted behavior

- Runs on Node.js 24+ with no external workforce API, paid credential, or required cloud service.
- Uses durable atomic local persistence with a configurable path and realistic replaceable seed data.
- Supports unlimited employees, locations, shifts, timesheets, leave, availability, swaps, and retained history.
- Provides full-workspace JSON import/export and per-collection JSON/CSV exports.
- Ships under MIT with reverse-proxy authentication, timezone, and transactional/multi-writer deployment guidance.

## Acceptance criteria

- All core entities support create, view, edit, search, filter, sort, relation-aware detail, archive, restore, JSON export, and CSV export.
- Server validation covers required fields, email/URL/date/timestamp formats, ranges, active relations, and chronological constraints.
- Shift publish/fill, clock-in/out or time calculation, time-entry approval, leave decision, and swap decision persist and append actor-attributed audit entries.
- Regular/overtime hours, gross pay, estimated shift cost, and dashboard analytics are computed from stored records using the configured overtime threshold.
- Full workspace import normalizes data and preserves an import audit event.
- Same-origin JSON request integrity and server-side employee/manager/administrator authorization protect every mutation and export; trusted reverse-proxy identity is accepted only when explicitly enabled.
- Approved and Locked payroll calculations remain unchanged across later rate, policy, archive, restore, and restart operations; payable time intervals cannot overlap.
- Employee/status/date timesheet filters drive role-appropriate filtered and personal exports.
- No visible navigation or action is dead; success and error feedback is explicit.
- Browser QA verifies a real scheduling or timesheet mutation, zero console errors, and no document overflow at 1280px or 390px.
- Focused tests cover time calculations, chronology/range validation, workflow transitions, analytics, exports, persistence, and API mutations.
- README documents setup, calculations, architecture, scripts, storage, export, and deployment.

## Validation commands

```bash
npm install
npm run typecheck
npm run lint
npm test
npm run build
npm run secret-scan
```

Also run unfinished-marker, credential/private-key, and embedded-secret scans plus rendered desktop/mobile workflow verification.

## GitHub publishing expectations

After all checks pass and the no-secret scan is clean, initialize a standalone repository, configure `JoshuaStorm1017 <JoshuaStorm1017@gmail.com>` locally, commit the complete app, create public `JoshuaStorm1017/shiftstuff` if absent, push `main`, verify visibility and upstream state, and leave a clean worktree.
