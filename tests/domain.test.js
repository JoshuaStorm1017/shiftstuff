import assert from "node:assert/strict";
import test from "node:test";
import {
  applyWorkflowAction,
  archiveEntity,
  calculateWorkedHours,
  computeAnalytics,
  createDefaultState,
  createEntity,
  exportSnapshot,
  importSnapshot,
  normalizeState,
  restoreEntity,
  toCsv,
  updateEntity,
  updateWorkspace
} from "../server/domain.js";

test("weekly calculations allocate overtime and gross pay on the server", () => {
  const state = createDefaultState();
  const friday = state.timeEntries.find((entry) => entry.id === "tim_ava_fri");
  assert.equal(calculateWorkedHours(friday), 6);
  assert.equal(friday.regularHours, 0);
  assert.equal(friday.overtimeHours, 6);
  assert.equal(friday.grossPay, 216);
  assert.equal(friday.location, "Downtown");
  assert.equal(friday.payPeriod, "2026-07-06");

  const analytics = computeAnalytics(state);
  assert.deepEqual(analytics.metrics, {
    publishedShifts: 4,
    openShifts: 1,
    scheduledHours: 31.5,
    estimatedLaborCost: 500.88,
    overtimeRisk: 0,
    pendingLeave: 1,
    attendanceExceptions: 2
  });

  const settings = updateWorkspace(state, { overtimeThreshold: 35 });
  assert.equal(settings.ok, true);
  const thursday = state.timeEntries.find((entry) => entry.id === "tim_ava_thu");
  assert.equal(thursday.regularHours, 10);
  assert.equal(thursday.overtimeHours, 0);
  assert.equal(thursday.grossPay, 240);
  assert.deepEqual(computeAnalytics(state).payrollSummary, { regularHours: 40, overtimeHours: 0, grossPay: 960 });
  assert.deepEqual(computeAnalytics(state).submittedSummary, { count: 2, regularHours: 7.68, overtimeHours: 6, grossPay: 356.16 });
});

test("chronology, range, workspace location, and active relation validation reject unsafe records", () => {
  const state = createDefaultState();
  const invalidShift = createEntity(state, "shifts", {
    title: "Invalid close",
    location: "Unknown location",
    requiredRole: "Cook",
    employeeId: "missing_employee",
    isOpen: false,
    startAt: "2026-07-20T16:00",
    endAt: "2026-07-20T08:00",
    breakMinutes: -5,
    notes: ""
  });
  assert.equal(invalidShift.ok, false);
  assert.match(invalidShift.errors.join(" "), /active employee/);
  assert.match(invalidShift.errors.join(" "), /Shift end must follow/);
  assert.match(invalidShift.errors.join(" "), /at least 0/);
  assert.match(invalidShift.errors.join(" "), /workspace locations/);

  const invalidAvailability = createEntity(state, "availability", {
    employeeId: "emp_june",
    weekday: "Monday",
    specificDate: "",
    startTime: "18:00",
    endTime: "09:00",
    availabilityType: "Available",
    effectiveStart: "2026-08-31",
    effectiveEnd: "2026-08-01",
    notes: ""
  });
  assert.equal(invalidAvailability.ok, false);
  assert.match(invalidAvailability.errors.join(" "), /Availability end must follow/);
  assert.match(invalidAvailability.errors.join(" "), /Effective end must not precede/);
});

test("shift filling and publishing are persisted workflow transitions with audit events", () => {
  const state = createDefaultState();
  const created = createEntity(state, "shifts", {
    title: "Patio service",
    location: "Riverside",
    requiredRole: "Server",
    employeeId: "",
    isOpen: true,
    startAt: "2026-07-21T16:00",
    endAt: "2026-07-21T22:30",
    breakMinutes: 30,
    notes: "Weather permitting."
  });
  assert.equal(created.ok, true);
  const shift = state.shifts.at(-1);
  assert.equal(shift.status, "Draft");
  assert.equal(shift.estimatedHours, 6);

  const filled = applyWorkflowAction(state, "fill-shift", { id: shift.id, employeeId: "emp_nia" });
  assert.equal(filled.ok, true);
  assert.equal(shift.employeeId, "emp_nia");
  assert.equal(shift.isOpen, false);
  assert.equal(shift.estimatedCost, 109.5);

  const published = applyWorkflowAction(state, "publish-shift", { id: shift.id });
  assert.equal(published.ok, true);
  assert.equal(shift.status, "Published");
  assert.equal(state.activity[0].action, "published shift");
  assert.equal(state.activity[0].entityId, shift.id);
});

test("manual time entry progresses through approval and payroll lock", () => {
  const state = createDefaultState();
  const created = createEntity(state, "timeEntries", {
    employeeId: "emp_june",
    shiftId: "",
    workDate: "2026-07-13",
    clockIn: "2026-07-13T07:00",
    clockOut: "2026-07-13T15:30",
    breakMinutes: 30,
    exception: "",
    notes: "Manual entry from paper backup."
  });
  assert.equal(created.ok, true);
  const entry = state.timeEntries.at(-1);
  assert.equal(entry.status, "Submitted");
  assert.equal(entry.regularHours, 8);
  assert.equal(entry.overtimeHours, 0);
  assert.equal(entry.grossPay, 156);

  const rejected = applyWorkflowAction(state, "reject-time", { id: entry.id, exception: "Manager needs a clearer note." });
  assert.equal(rejected.ok, true);
  assert.equal(entry.status, "Rejected");
  assert.match(entry.exception, /clearer note/);
  assert.equal(updateEntity(state, "timeEntries", entry.id, { notes: "Paper backup verified by shift lead." }).ok, true);
  assert.equal(applyWorkflowAction(state, "submit-time", { id: entry.id }).ok, true);
  assert.equal(entry.status, "Submitted");
  assert.equal(applyWorkflowAction(state, "approve-time", { id: entry.id }).ok, true);
  assert.equal(entry.status, "Approved");
  assert.equal(entry.hourlyRateSnapshot, 19.5);
  assert.equal(entry.overtimeThresholdSnapshot, 40);
  assert.ok(entry.calculationFrozenAt);
  assert.equal(updateEntity(state, "timeEntries", entry.id, { notes: "Changed after approval" }).ok, false);
  assert.equal(applyWorkflowAction(state, "lock-time", { id: entry.id }).ok, true);
  assert.equal(entry.status, "Locked");

  const editLocked = updateEntity(state, "timeEntries", entry.id, { notes: "Changed after lock" });
  assert.equal(editLocked.ok, false);
  assert.match(editLocked.errors[0], /cannot be edited/);
});

test("leave and swap decisions capture managers and update related shifts", () => {
  const state = createDefaultState();
  const leave = state.timeOffRequests.find((request) => request.id === "pto_mateo");
  const approvedLeave = applyWorkflowAction(state, "approve-leave", {
    id: leave.id,
    approver: "Morgan Lee",
    decisionNote: "Prep coverage moved to Ava."
  });
  assert.equal(approvedLeave.ok, true);
  assert.equal(leave.status, "Approved");
  assert.equal(leave.approver, "Morgan Lee");
  assert.match(leave.decidedDate, /^\d{4}-\d{2}-\d{2}$/);

  const newServer = createEntity(state, "employees", {
    name: "Samira Cole",
    email: "samira.cole@example.test",
    phone: "555-0199",
    role: "Server",
    location: "Riverside",
    manager: "Morgan Lee",
    hourlyRate: 18.75,
    status: "Active",
    startDate: "2026-07-01",
    endDate: ""
  });
  assert.equal(newServer.ok, true);
  const samira = state.employees.at(-1);
  const swap = state.swapRequests.find((request) => request.id === "swp_dinner");
  const approvedSwap = applyWorkflowAction(state, "approve-swap", {
    id: swap.id,
    requestedEmployeeId: samira.id,
    manager: "Morgan Lee",
    decisionNote: "Role and availability confirmed."
  });
  assert.equal(approvedSwap.ok, true);
  assert.equal(swap.status, "Approved");
  assert.equal(state.shifts.find((shift) => shift.id === swap.shiftId).employeeId, samira.id);
  assert.ok(state.activity.some((item) => item.action === "reassigned shift through approved swap"));
});

test("archive integrity blocks referenced records and supports safe restore", () => {
  const state = createDefaultState();
  const blocked = archiveEntity(state, "employees", "emp_ava");
  assert.equal(blocked.ok, false);
  assert.match(blocked.errors[0], /active records still reference/);

  const created = createEntity(state, "employees", {
    name: "Archive Candidate",
    email: "archive.candidate@example.test",
    phone: "555-0188",
    role: "Cashier",
    location: "Downtown",
    manager: "Morgan Lee",
    hourlyRate: 17,
    status: "Inactive",
    startDate: "2026-01-02",
    endDate: "2026-06-30"
  });
  assert.equal(created.ok, true);
  const employee = state.employees.at(-1);
  assert.equal(archiveEntity(state, "employees", employee.id).ok, true);
  assert.ok(employee.archivedAt);
  assert.equal(restoreEntity(state, "employees", employee.id).ok, true);
  assert.equal(employee.archivedAt, null);
});

test("open exports and full import preserve data and append an import audit event", () => {
  const source = createDefaultState();
  const csv = toCsv([{ id: "row_1", notes: "Late, manager approved", nested: { status: "ready" } }]);
  assert.match(csv, /"Late, manager approved"/);
  assert.match(csv, /nested.status/);
  const formulaSafe = toCsv([{ id: "row_2", notes: "=HYPERLINK(\"https://example.test\")" }]);
  assert.match(formulaSafe, /'=HYPERLINK/);

  const snapshot = exportSnapshot(source);
  snapshot.workspace.organizationName = "Imported Workforce";
  const target = createDefaultState();
  const imported = importSnapshot(target, snapshot);
  assert.equal(imported.ok, true);
  assert.equal(target.workspace.organizationName, "Imported Workforce");
  assert.equal(target.activity[0].action, "imported workspace backup");
  assert.equal(target.activity[0].metadata.product, "shiftstuff");

  const incomplete = exportSnapshot(target);
  delete incomplete.timeEntries;
  const incompleteResult = importSnapshot(target, incomplete);
  assert.equal(incompleteResult.ok, false);
  assert.match(incompleteResult.errors[0], /missing collections/);
});

test("approved and locked payroll snapshots survive rate, policy, archive, restore, and reload calculations", () => {
  const state = createDefaultState();
  const locked = state.timeEntries.find((entry) => entry.id === "tim_ava_mon");
  const approved = state.timeEntries.find((entry) => entry.id === "tim_ava_thu");
  const lockedBefore = { regularHours: locked.regularHours, overtimeHours: locked.overtimeHours, grossPay: locked.grossPay, hourlyRateSnapshot: locked.hourlyRateSnapshot };
  const approvedBefore = { regularHours: approved.regularHours, overtimeHours: approved.overtimeHours, grossPay: approved.grossPay, hourlyRateSnapshot: approved.hourlyRateSnapshot };

  assert.equal(updateEntity(state, "employees", "emp_ava", { hourlyRate: 31 }).ok, true);
  assert.equal(updateWorkspace(state, { overtimeThreshold: 30, overtimeMultiplier: 2 }).ok, true);
  assert.deepEqual({ regularHours: locked.regularHours, overtimeHours: locked.overtimeHours, grossPay: locked.grossPay, hourlyRateSnapshot: locked.hourlyRateSnapshot }, lockedBefore);
  assert.deepEqual({ regularHours: approved.regularHours, overtimeHours: approved.overtimeHours, grossPay: approved.grossPay, hourlyRateSnapshot: approved.hourlyRateSnapshot }, approvedBefore);

  assert.equal(archiveEntity(state, "timeEntries", locked.id).ok, true);
  assert.deepEqual({ regularHours: locked.regularHours, overtimeHours: locked.overtimeHours, grossPay: locked.grossPay, hourlyRateSnapshot: locked.hourlyRateSnapshot }, lockedBefore);
  assert.equal(restoreEntity(state, "timeEntries", locked.id).ok, true);
  assert.deepEqual({ regularHours: locked.regularHours, overtimeHours: locked.overtimeHours, grossPay: locked.grossPay, hourlyRateSnapshot: locked.hourlyRateSnapshot }, lockedBefore);
  const reloaded = normalizeState(JSON.parse(JSON.stringify(state)));
  const reloadedLocked = reloaded.timeEntries.find((entry) => entry.id === locked.id);
  assert.deepEqual({ regularHours: reloadedLocked.regularHours, overtimeHours: reloadedLocked.overtimeHours, grossPay: reloadedLocked.grossPay, hourlyRateSnapshot: reloadedLocked.hourlyRateSnapshot }, lockedBefore);
});

test("rejected time is excluded from overtime allocation and submitted time is reported separately", () => {
  const state = createDefaultState();
  assert.equal(updateWorkspace(state, { overtimeThreshold: 8 }).ok, true);
  const first = createEntity(state, "timeEntries", {
    employeeId: "emp_june", shiftId: "", workDate: "2026-08-03", clockIn: "2026-08-03T08:00", clockOut: "2026-08-03T16:00", breakMinutes: 0, exception: "", notes: "Needs review"
  });
  assert.equal(first.ok, true);
  const rejected = state.timeEntries.at(-1);
  assert.equal(applyWorkflowAction(state, "reject-time", { id: rejected.id, exception: "Incorrect source" }).ok, true);

  const second = createEntity(state, "timeEntries", {
    employeeId: "emp_june", shiftId: "", workDate: "2026-08-04", clockIn: "2026-08-04T08:00", clockOut: "2026-08-04T16:00", breakMinutes: 0, exception: "", notes: "Valid shift"
  });
  assert.equal(second.ok, true);
  const submitted = state.timeEntries.at(-1);
  assert.equal(submitted.regularHours, 8);
  assert.equal(submitted.overtimeHours, 0);
  assert.equal(computeAnalytics(state).payrollSummary.grossPay, 960);
  assert.equal(computeAnalytics(state).submittedSummary.count, 3);
  assert.equal(applyWorkflowAction(state, "approve-time", { id: submitted.id }).ok, true);
  assert.equal(computeAnalytics(state).payrollSummary.grossPay, 1116);
});

test("overlapping payable time entries for one employee are rejected", () => {
  const state = createDefaultState();
  const input = {
    employeeId: "emp_june", shiftId: "", workDate: "2026-08-10", clockIn: "2026-08-10T08:00", clockOut: "2026-08-10T16:00", breakMinutes: 0, exception: "", notes: "First source"
  };
  assert.equal(createEntity(state, "timeEntries", input).ok, true);
  const duplicate = createEntity(state, "timeEntries", { ...input, notes: "Duplicate source" });
  assert.equal(duplicate.ok, false);
  assert.match(duplicate.errors.join(" "), /overlapping payable time entry/);
});

test("server-recorded workflow dates use the configured IANA workspace timezone", () => {
  const state = createDefaultState();
  assert.equal(createEntity(state, "timeEntries", {
    employeeId: "emp_june", shiftId: "", workDate: "2026-07-15", clockIn: "", clockOut: "", breakMinutes: 0, exception: "", notes: "Late local clock"
  }).ok, true);
  const entry = state.timeEntries.at(-1);
  assert.equal(applyWorkflowAction(state, "clock-in", { id: entry.id }, { now: "2026-07-16T03:58:00.000Z" }).ok, true);
  assert.equal(entry.workDate, "2026-07-15");

  const leave = state.timeOffRequests.find((request) => request.id === "pto_mateo");
  assert.equal(applyWorkflowAction(state, "approve-leave", { id: leave.id, approver: "Morgan Lee", decisionNote: "Covered" }, { now: "2026-07-16T03:58:00.000Z" }).ok, true);
  assert.equal(leave.decidedDate, "2026-07-15");
});

test("swap approval rejects a request after the offered shift changes assignee", () => {
  const state = createDefaultState();
  for (const [name, email] of [["Samira Cole", "samira.audit@example.test"], ["Quinn Ray", "quinn.audit@example.test"]]) {
    assert.equal(createEntity(state, "employees", { name, email, phone: "555-0199", role: "Server", location: "Riverside", manager: "Morgan Lee", hourlyRate: 19, status: "Active", startDate: "2026-07-01", endDate: "" }).ok, true);
  }
  const samira = state.employees.find((employee) => employee.email === "samira.audit@example.test");
  const quinn = state.employees.find((employee) => employee.email === "quinn.audit@example.test");
  assert.equal(updateEntity(state, "shifts", "shf_dinner", { employeeId: samira.id }).ok, true);
  const swap = state.swapRequests.find((request) => request.id === "swp_dinner");
  const approved = applyWorkflowAction(state, "approve-swap", { id: swap.id, requestedEmployeeId: quinn.id, manager: "Morgan Lee", decisionNote: "Old request" });
  assert.equal(approved.ok, false);
  assert.match(approved.errors.join(" "), /no longer the current shift assignee/);
  assert.equal(state.shifts.find((shift) => shift.id === "shf_dinner").employeeId, samira.id);
});

test("imports reject wrong versions, missing audit history, unsafe IDs, and invalid archived records", () => {
  const target = createDefaultState();
  const wrongProduct = exportSnapshot(target);
  wrongProduct.product = "other-product";
  assert.match(importSnapshot(target, wrongProduct).errors[0], /product/);

  const wrongSchema = exportSnapshot(target);
  wrongSchema.schemaVersion = 1;
  assert.match(importSnapshot(target, wrongSchema).errors[0], /schemaVersion/);

  const missingActivity = exportSnapshot(target);
  delete missingActivity.activity;
  assert.match(importSnapshot(target, missingActivity).errors[0], /activity/);

  const unsafeId = exportSnapshot(target);
  unsafeId.employees[0].id = `bad-id\" data-injected=\"yes`;
  assert.match(importSnapshot(target, unsafeId).errors.join(" "), /ID must use/);

  const invalidArchived = exportSnapshot(target);
  invalidArchived.availability[0].archivedAt = "2026-07-16T12:00:00.000Z";
  invalidArchived.availability[0].startTime = "18:00";
  invalidArchived.availability[0].endTime = "09:00";
  assert.match(importSnapshot(target, invalidArchived).errors.join(" "), /Availability end must follow/);
});

test("imports require audit history and preserve durable local events without duplication", () => {
  const emptyHistory = exportSnapshot(createDefaultState());
  emptyHistory.activity = [];
  const emptyResult = importSnapshot(createDefaultState(), emptyHistory);
  assert.equal(emptyResult.ok, false);
  assert.match(emptyResult.errors.join(" "), /activity history/i);

  const target = createDefaultState();
  assert.equal(createEntity(target, "employees", {
    name: "Local Audit Witness",
    email: "local.audit.witness@example.test",
    phone: "555-0166",
    role: "Cashier",
    location: "Downtown",
    manager: "Morgan Lee",
    hourlyRate: 18,
    status: "Active",
    startDate: "2026-07-16",
    endDate: ""
  }).ok, true);
  const localEvent = structuredClone(target.activity[0]);
  const olderBackup = exportSnapshot(createDefaultState());

  assert.equal(importSnapshot(target, olderBackup).ok, true);
  assert.equal(target.employees.some((employee) => employee.email === "local.audit.witness@example.test"), false);
  assert.equal(target.activity.filter((event) => event.id === localEvent.id).length, 1);
  assert.deepEqual(target.activity.find((event) => event.id === localEvent.id), localEvent);

  const roundTrip = exportSnapshot(target);
  assert.equal(importSnapshot(target, roundTrip).ok, true);
  assert.equal(target.activity.filter((event) => event.id === localEvent.id).length, 1);
});

test("imports require strict ISO workspace, row, archive, activity, and frozen timestamps", () => {
  const cases = [
    ["workspace created", (snapshot) => { snapshot.workspace.createdAt = "42"; }],
    ["workspace updated", (snapshot) => { snapshot.workspace.updatedAt = "42"; }],
    ["row created", (snapshot) => { snapshot.employees[0].createdAt = "42"; }],
    ["row updated", (snapshot) => { snapshot.shifts[0].updatedAt = "42"; }],
    ["archive", (snapshot) => { snapshot.availability[0].archivedAt = "42"; }],
    ["activity", (snapshot) => { snapshot.activity[0].createdAt = "42"; }],
    ["frozen", (snapshot) => { snapshot.timeEntries.find((entry) => entry.id === "tim_ava_mon").calculationFrozenAt = "42"; }]
  ];

  for (const [label, mutate] of cases) {
    const snapshot = exportSnapshot(createDefaultState());
    mutate(snapshot);
    const imported = importSnapshot(createDefaultState(), snapshot);
    assert.equal(imported.ok, false, `${label} timestamp should be rejected`);
    assert.match(imported.errors.join(" "), /ISO timestamp/i, label);
  }
});

test("imports cannot rewrite existing finalized time sources or frozen payroll snapshots", () => {
  const cases = [
    ["clock source", (entry) => { entry.clockIn = "2026-07-06T05:30"; }],
    ["break source", (entry) => { entry.breakMinutes = 15; }],
    ["status", (entry) => { entry.status = "Approved"; }],
    ["regular/overtime split and pay", (entry) => {
      entry.regularHours = 0;
      entry.overtimeHours = 10;
      entry.grossPay = 360;
    }],
    ["rate snapshot and pay", (entry) => {
      entry.hourlyRateSnapshot = 30;
      entry.grossPay = 300;
    }],
    ["threshold snapshot", (entry) => { entry.overtimeThresholdSnapshot = 35; }],
    ["multiplier snapshot", (entry) => { entry.overtimeMultiplierSnapshot = 2; }],
    ["freeze timestamp", (entry) => { entry.calculationFrozenAt = "2026-07-07T15:00:00.000Z"; }]
  ];

  for (const [label, mutate] of cases) {
    const snapshot = exportSnapshot(createDefaultState());
    mutate(snapshot.timeEntries.find((entry) => entry.id === "tim_ava_mon"));
    const imported = importSnapshot(createDefaultState(), snapshot);
    assert.equal(imported.ok, false, `${label} alteration should be rejected`);
    assert.match(imported.errors.join(" "), /existing finalized time entry tim_ava_mon/i, label);
  }
});

test("new finalized imports require exact frozen allocation and corroborating workflow activity", () => {
  const source = createDefaultState();
  assert.equal(createEntity(source, "timeEntries", {
    employeeId: "emp_june",
    shiftId: "",
    workDate: "2026-08-24",
    clockIn: "2026-08-24T07:00",
    clockOut: "2026-08-24T15:30",
    breakMinutes: 30,
    exception: "",
    notes: "Verified migration source."
  }).ok, true);
  const finalized = source.timeEntries.at(-1);
  assert.equal(applyWorkflowAction(source, "approve-time", { id: finalized.id }).ok, true);
  assert.equal(applyWorkflowAction(source, "lock-time", { id: finalized.id }).ok, true);

  const legitimate = exportSnapshot(source);
  const target = createDefaultState();
  assert.equal(importSnapshot(target, legitimate).ok, true);
  const restored = target.timeEntries.find((entry) => entry.id === finalized.id);
  assert.equal(restored.status, "Locked");
  assert.equal(restored.regularHours, 8);
  assert.equal(restored.overtimeHours, 0);
  assert.equal(restored.grossPay, 156);

  const rewritten = exportSnapshot(source);
  const rewrittenEntry = rewritten.timeEntries.find((entry) => entry.id === finalized.id);
  rewrittenEntry.regularHours = 0;
  rewrittenEntry.overtimeHours = 8;
  rewrittenEntry.grossPay = 234;
  const rewrittenResult = importSnapshot(createDefaultState(), rewritten);
  assert.equal(rewrittenResult.ok, false);
  assert.match(rewrittenResult.errors.join(" "), /frozen regular and overtime allocation/i);

  const missingEvidence = exportSnapshot(source);
  missingEvidence.activity = missingEvidence.activity.filter((event) => event.entityId !== finalized.id);
  const missingEvidenceResult = importSnapshot(createDefaultState(), missingEvidence);
  assert.equal(missingEvidenceResult.ok, false);
  assert.match(missingEvidenceResult.errors.join(" "), /approval and lock activity/i);
});
