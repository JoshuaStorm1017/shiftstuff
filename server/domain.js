import { APP_CONFIG } from "./config.js";

const isoDatePattern = /^\d{4}-\d{2}-\d{2}$/;
const dateTimePattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?$/;
const isoTimestampPattern = /^(\d{4})-(\d{2})-(\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;
const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const safeIdPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const finalizedTimeStatuses = new Set(["Approved", "Locked"]);
const overtimeAllocationStatuses = new Set(["Submitted", "Approved", "Locked"]);
const activityEntityTypes = new Set(["workspace", ...APP_CONFIG.collections.map((collection) => collection.key)]);

export function nowIso() {
  return new Date().toISOString();
}

export function uid(prefix = "id") {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}

export function clean(value) {
  return String(value ?? "").trim();
}

export function isSafeId(value) {
  return safeIdPattern.test(clean(value));
}

export function localDateInTimeZone(value, timeZone) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).formatToParts(date);
    const byType = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    return `${byType.year}-${byType.month}-${byType.day}`;
  } catch {
    return "";
  }
}

export function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

export function publicConfig() {
  const { seeds: _seeds, ...rest } = APP_CONFIG;
  return clone(rest);
}

export function collectionKeys() {
  return APP_CONFIG.collections.map((collection) => collection.key);
}

export function getCollectionConfig(key) {
  const config = APP_CONFIG.collections.find((collection) => collection.key === key);
  if (!config) throw new Error(`Unknown collection: ${key}`);
  return config;
}

export function createDefaultState() {
  const state = clone(APP_CONFIG.seeds);
  for (const collection of APP_CONFIG.collections) {
    state[collection.key] = Array.isArray(state[collection.key]) ? state[collection.key] : [];
  }
  state.activity = Array.isArray(state.activity) ? state.activity : [];
  state.workspace = state.workspace || { id: `workspace_${APP_CONFIG.slug}` };
  state.session = state.session || { userId: "usr_local", userName: "Local Admin", role: "administrator" };
  return recalculateDerived(state);
}

export function normalizeState(input) {
  const base = clone(APP_CONFIG.seeds);
  const source = input && typeof input === "object" && !Array.isArray(input) ? clone(input) : {};
  const state = {
    session: { ...base.session, ...(source.session || {}) },
    workspace: { ...base.workspace, ...(source.workspace || {}) },
    activity: Array.isArray(source.activity) ? source.activity : base.activity
  };
  for (const collection of APP_CONFIG.collections) {
    state[collection.key] = Array.isArray(source[collection.key]) ? source[collection.key] : base[collection.key];
  }
  return recalculateDerived(state);
}

export function activeRows(state, collectionKey) {
  return (state[collectionKey] || []).filter((row) => !row.archivedAt);
}

export function addActivity(state, action, entityType, entityId, metadata = {}) {
  state.activity.unshift({
    id: uid("act"),
    actor: state.session?.userName || "Local Admin",
    action,
    entityType,
    entityId,
    metadata,
    createdAt: nowIso()
  });
}

export function validateWorkspace(input, state = null) {
  const workingState = state || { workspace: input || {} };
  const value = {};
  const errors = [];
  for (const field of APP_CONFIG.workspaceFields) {
    value[field.name] = normalizeField(field, input?.[field.name], workingState, errors, {});
    if (field.required && isEmptyValue(value[field.name])) errors.push(`${field.label} is required.`);
  }
  if (value.timezone) {
    try {
      new Intl.DateTimeFormat("en", { timeZone: value.timezone }).format(new Date());
    } catch {
      errors.push("Timezone must be a valid IANA timezone name such as America/Detroit.");
    }
  }
  return result(errors, value);
}

export function updateWorkspace(state, patch) {
  const validation = validateWorkspace({ ...state.workspace, ...patch }, state);
  if (!validation.ok) return validation;
  const locations = new Set(validation.value.locations);
  for (const collectionKey of ["employees", "shifts"]) {
    const invalid = activeRows(state, collectionKey).find((row) => !locations.has(row.location));
    if (invalid) return result([`Locations must retain ${invalid.location} while active ${collectionKey} records use it.`]);
  }
  state.workspace = { ...state.workspace, ...validation.value, updatedAt: nowIso() };
  recalculateDerived(state);
  addActivity(state, "updated workspace settings", "workspace", state.workspace.id, {
    organizationName: state.workspace.organizationName,
    overtimeThreshold: state.workspace.overtimeThreshold
  });
  return result([], shapeState(state));
}

export function validateEntity(state, collectionKey, input, existing = null, options = {}) {
  const collection = getCollectionConfig(collectionKey);
  const errors = [];
  const value = {};
  for (const field of collection.fields) {
    if (field.computed) continue;
    const supplied = input?.[field.name];
    const raw = field.workflowOnly && existing
      ? existing[field.name]
      : supplied ?? existing?.[field.name] ?? field.default ?? "";
    value[field.name] = normalizeField(field, raw, state, errors, {
      collectionKey,
      currentId: existing?.id || "",
      allowArchivedRelations: Boolean(options.allowArchivedRelations)
    });
    if (field.required && isEmptyValue(value[field.name])) errors.push(`${field.label} is required.`);
  }
  validateCollectionRules(state, collectionKey, value, existing, errors, options);
  return result(errors, value);
}

export function createEntity(state, collectionKey, input) {
  const collection = getCollectionConfig(collectionKey);
  const initial = { ...input };
  if (collectionKey === "shifts") initial.status = "Draft";
  if (collectionKey === "timeEntries") initial.status = initial.clockIn && initial.clockOut ? "Submitted" : "Draft";
  if (collectionKey === "timeOffRequests" || collectionKey === "swapRequests") initial.status = "Pending";
  const validation = validateEntity(state, collectionKey, initial);
  if (!validation.ok) return validation;
  const timestamp = nowIso();
  const row = {
    id: uid(collection.prefix),
    ...validation.value,
    archivedAt: null,
    createdAt: timestamp,
    updatedAt: timestamp
  };
  state[collectionKey].push(row);
  recalculateDerived(state);
  addActivity(state, `created ${collection.singular.toLowerCase()}`, collectionKey, row.id, rowSummary(collection, row));
  return result([], shapeState(state), 201);
}

export function updateEntity(state, collectionKey, id, input) {
  const collection = getCollectionConfig(collectionKey);
  const row = findActiveRow(state, collectionKey, id);
  if (!row) return result([`${collection.singular} was not found.`], null, 404);
  if (collectionKey === "timeEntries" && !["Draft", "Rejected"].includes(row.status)) {
    return result([`${row.status} time entries cannot be edited. Reject a submitted entry before correcting it; approved payroll history is immutable.`]);
  }
  const validation = validateEntity(state, collectionKey, input, row);
  if (!validation.ok) return validation;
  Object.assign(row, validation.value, { updatedAt: nowIso() });
  recalculateDerived(state);
  addActivity(state, `updated ${collection.singular.toLowerCase()}`, collectionKey, row.id, rowSummary(collection, row));
  return result([], shapeState(state));
}

export function archiveEntity(state, collectionKey, id) {
  const collection = getCollectionConfig(collectionKey);
  const row = findActiveRow(state, collectionKey, id);
  if (!row) return result([`${collection.singular} was not found.`], null, 404);
  const dependents = activeDependents(state, collectionKey, id);
  if (dependents.length) {
    const labels = dependents.slice(0, 4).map((item) => `${item.collection.singular} “${item.label}”`).join(", ");
    return result([`Archive blocked because active records still reference this ${collection.singular.toLowerCase()}: ${labels}.`]);
  }
  row.archivedAt = nowIso();
  row.updatedAt = row.archivedAt;
  recalculateDerived(state);
  addActivity(state, `archived ${collection.singular.toLowerCase()}`, collectionKey, row.id, rowSummary(collection, row));
  return result([], shapeState(state));
}

export function restoreEntity(state, collectionKey, id) {
  const collection = getCollectionConfig(collectionKey);
  const row = (state[collectionKey] || []).find((item) => item.id === id);
  if (!row) return result([`${collection.singular} was not found.`], null, 404);
  if (!row.archivedAt) return result([`${collection.singular} is already active.`]);
  const validation = validateEntity(state, collectionKey, row, row);
  if (!validation.ok) return validation;
  Object.assign(row, validation.value, { archivedAt: null, updatedAt: nowIso() });
  recalculateDerived(state);
  addActivity(state, `restored ${collection.singular.toLowerCase()}`, collectionKey, row.id, rowSummary(collection, row));
  return result([], shapeState(state));
}

export function applyWorkflowAction(state, actionKey, payload = {}, options = {}) {
  const action = APP_CONFIG.actions.find((item) => item.key === actionKey);
  if (!action) return result(["Workflow action is not supported."], null, 404);
  const collection = getCollectionConfig(action.collection);
  const row = findActiveRow(state, action.collection, clean(payload.id));
  if (!row) return result([`${collection.singular} was not found.`], null, 404);
  const rowBefore = clone(row);
  let relatedRow = null;
  let relatedBefore = null;
  let relatedActivity = null;
  if (action.from && !action.from.includes(row[action.fromField])) {
    return result([`${action.label} is not available while ${action.fromField} is ${row[action.fromField]}.`]);
  }
  if (action.when && !matchesWhere(row, action.when)) return result([`${action.label} is not available for this record.`]);

  const actionInput = validateActionInput(state, action, payload);
  if (!actionInput.ok) return actionInput;
  const values = actionInput.value;
  const timestamp = validTimestamp(options.now) ? new Date(options.now).toISOString() : nowIso();

  if (action.type === "clockIn") {
    row.clockIn = timestamp;
    row.clockOut = "";
    row.workDate = localDateInTimeZone(timestamp, state.workspace.timezone);
    row.status = "Clocked in";
  } else if (action.type === "clockOut") {
    if (dateTime(timestamp) <= dateTime(row.clockIn)) return result(["Clock out must follow clock in."]);
    row.clockOut = timestamp;
    row.status = "Submitted";
  } else if (action.type === "fillShift") {
    const employee = findActiveRow(state, "employees", values.employeeId);
    if (!employee || employee.status !== "Active") return result(["Assignee must be an active employee."]);
    if (employee.role !== row.requiredRole) return result([`Assignee role must be ${row.requiredRole}.`]);
    row.employeeId = employee.id;
    row.isOpen = false;
  } else if (action.type === "decide") {
    Object.assign(row, values, { status: action.decision });
    if (action.collection === "timeOffRequests") row.decidedDate = localDateInTimeZone(timestamp, state.workspace.timezone);
  } else if (action.type === "approveSwap") {
    const shift = findActiveRow(state, "shifts", row.shiftId);
    const employee = findActiveRow(state, "employees", values.requestedEmployeeId);
    if (!shift) return result(["The referenced shift is no longer active."]);
    if (shift.employeeId !== row.offeredById) return result(["The employee offering this swap is no longer the current shift assignee. Review the updated schedule before deciding."]);
    if (!employee || employee.status !== "Active") return result(["New assignee must be an active employee."]);
    if (employee.id === row.offeredById) return result(["New assignee must differ from the employee offering the shift."]);
    if (employee.role !== shift.requiredRole) return result([`New assignee role must be ${shift.requiredRole}.`]);
    relatedRow = shift;
    relatedBefore = clone(shift);
    Object.assign(row, values, { status: "Approved" });
    Object.assign(shift, { employeeId: employee.id, isOpen: false, status: "Published", updatedAt: timestamp });
    relatedActivity = { action: "reassigned shift through approved swap", row: shift };
  } else {
    for (const requiredField of action.requires || []) {
      if (isEmptyValue(row[requiredField])) return result([`${fieldLabel(collection, requiredField)} is required before ${action.label.toLowerCase()}.`]);
    }
    Object.assign(row, action.set || {});
  }

  if (actionKey === "approve-time") freezeTimeEntry(state, row, timestamp);

  row.updatedAt = timestamp;
  const validation = validateEntity(state, action.collection, row, row);
  const relatedValidation = relatedRow ? validateEntity(state, "shifts", relatedRow, relatedRow) : result([], {});
  if (!validation.ok || !relatedValidation.ok) {
    replaceObject(row, rowBefore);
    if (relatedRow && relatedBefore) replaceObject(relatedRow, relatedBefore);
    recalculateDerived(state);
    return validation.ok ? relatedValidation : validation;
  }
  recalculateDerived(state);
  if (relatedActivity) addActivity(state, relatedActivity.action, "shifts", relatedActivity.row.id, rowSummary(getCollectionConfig("shifts"), relatedActivity.row));
  addActivity(state, action.activity, action.collection, row.id, rowSummary(collection, row));
  return result([], shapeState(state));
}

export function calculateWorkedHours(entry) {
  if (!entry?.clockIn || !entry?.clockOut) return 0;
  const start = dateTime(entry.clockIn);
  const end = dateTime(entry.clockOut);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
  return round2(Math.max(0, (end - start) / 3_600_000 - Number(entry.breakMinutes || 0) / 60));
}

function freezeTimeEntry(state, entry, timestamp = nowIso()) {
  const employee = (state.employees || []).find((item) => item.id === entry.employeeId);
  entry.hourlyRateSnapshot = Number(employee?.hourlyRate || 0);
  entry.overtimeThresholdSnapshot = Number(state.workspace?.overtimeThreshold || 40);
  entry.overtimeMultiplierSnapshot = Number(state.workspace?.overtimeMultiplier || 1.5);
  entry.calculationFrozenAt = timestamp;
}

function hasFrozenCalculation(entry) {
  return finalizedTimeStatuses.has(entry.status)
    && finiteStoredNumber(entry.regularHours)
    && finiteStoredNumber(entry.overtimeHours)
    && finiteStoredNumber(entry.grossPay)
    && finiteStoredNumber(entry.hourlyRateSnapshot)
    && finiteStoredNumber(entry.overtimeThresholdSnapshot)
    && finiteStoredNumber(entry.overtimeMultiplierSnapshot)
    && validTimestamp(entry.calculationFrozenAt);
}

function migrateLegacyFrozenCalculation(state, entry) {
  if (!finalizedTimeStatuses.has(entry.status) || hasFrozenCalculation(entry)) return;
  const employee = (state.employees || []).find((item) => item.id === entry.employeeId);
  entry.regularHours = finiteStoredNumber(entry.regularHours) ? Number(entry.regularHours) : calculateWorkedHours(entry);
  entry.overtimeHours = finiteStoredNumber(entry.overtimeHours) ? Number(entry.overtimeHours) : 0;
  entry.hourlyRateSnapshot = finiteStoredNumber(entry.hourlyRateSnapshot) ? Number(entry.hourlyRateSnapshot) : Number(employee?.hourlyRate || 0);
  entry.overtimeThresholdSnapshot = finiteStoredNumber(entry.overtimeThresholdSnapshot) ? Number(entry.overtimeThresholdSnapshot) : Number(state.workspace?.overtimeThreshold || 40);
  entry.overtimeMultiplierSnapshot = finiteStoredNumber(entry.overtimeMultiplierSnapshot) ? Number(entry.overtimeMultiplierSnapshot) : Number(state.workspace?.overtimeMultiplier || 1.5);
  entry.grossPay = finiteStoredNumber(entry.grossPay)
    ? Number(entry.grossPay)
    : round2(entry.regularHours * entry.hourlyRateSnapshot + entry.overtimeHours * entry.hourlyRateSnapshot * entry.overtimeMultiplierSnapshot);
  entry.calculationFrozenAt = validTimestamp(entry.calculationFrozenAt)
    ? entry.calculationFrozenAt
    : validTimestamp(entry.updatedAt) ? entry.updatedAt : nowIso();
}

export function recalculateDerived(state) {
  const employees = new Map((state.employees || []).map((employee) => [employee.id, employee]));
  for (const shift of state.shifts || []) {
    const elapsed = durationHours(shift.startAt, shift.endAt);
    shift.estimatedHours = round2(Math.max(0, elapsed - Number(shift.breakMinutes || 0) / 60));
    const rate = Number(employees.get(shift.employeeId)?.hourlyRate || 0);
    shift.estimatedCost = round2(shift.estimatedHours * rate);
  }

  const threshold = Number(state.workspace?.overtimeThreshold || 40);
  const multiplier = Number(state.workspace?.overtimeMultiplier || 1.5);
  for (const entry of state.timeEntries || []) {
    entry.payPeriod = weekStartDate(entry.workDate, state.workspace?.weekStartsOn);
    const currentLocation = (state.shifts || []).find((shift) => shift.id === entry.shiftId)?.location || employees.get(entry.employeeId)?.location || "";
    if (!finalizedTimeStatuses.has(entry.status) || !entry.location) entry.location = currentLocation;
    migrateLegacyFrozenCalculation(state, entry);
  }

  const totals = new Map();
  const entries = activeRows(state, "timeEntries").sort((a, b) => {
    return String(a.clockIn || `${a.workDate}T00:00`).localeCompare(String(b.clockIn || `${b.workDate}T00:00`));
  });
  for (const entry of entries) {
    const worked = calculateWorkedHours(entry);
    const key = `${entry.employeeId}:${entry.payPeriod}`;
    const previous = totals.get(key) || 0;
    if (hasFrozenCalculation(entry)) {
      totals.set(key, round2(previous + worked));
      continue;
    }
    const regular = Math.min(worked, Math.max(0, threshold - previous));
    const overtime = Math.max(0, worked - regular);
    const rate = Number(employees.get(entry.employeeId)?.hourlyRate || 0);
    entry.regularHours = round2(regular);
    entry.overtimeHours = round2(overtime);
    entry.grossPay = round2(regular * rate + overtime * rate * multiplier);
    entry.hourlyRateSnapshot = "";
    entry.overtimeThresholdSnapshot = "";
    entry.overtimeMultiplierSnapshot = "";
    entry.calculationFrozenAt = "";
    if (overtimeAllocationStatuses.has(entry.status)) totals.set(key, round2(previous + worked));
  }
  return state;
}

export function computeAnalytics(state) {
  recalculateDerived(state);
  const shifts = activeRows(state, "shifts");
  const scheduled = shifts.filter((shift) => ["Published", "Completed"].includes(shift.status));
  const employeeWeeks = new Map();
  for (const shift of scheduled.filter((item) => item.employeeId)) {
    const key = `${shift.employeeId}:${weekStartDate(shift.startAt.slice(0, 10), state.workspace.weekStartsOn)}`;
    employeeWeeks.set(key, round2((employeeWeeks.get(key) || 0) + Number(shift.estimatedHours || 0)));
  }
  const timeEntries = activeRows(state, "timeEntries");
  const payableEntries = timeEntries.filter((entry) => finalizedTimeStatuses.has(entry.status));
  const submittedEntries = timeEntries.filter((entry) => entry.status === "Submitted");
  const metrics = {
    publishedShifts: shifts.filter((shift) => shift.status === "Published").length,
    openShifts: shifts.filter((shift) => shift.status === "Published" && shift.isOpen).length,
    scheduledHours: round2(sumBy(scheduled, "estimatedHours")),
    estimatedLaborCost: round2(sumBy(scheduled, "estimatedCost")),
    overtimeRisk: [...employeeWeeks.values()].filter((hours) => hours > Number(state.workspace.overtimeThreshold)).length,
    pendingLeave: activeRows(state, "timeOffRequests").filter((request) => request.status === "Pending").length,
    attendanceExceptions: timeEntries.filter((entry) => clean(entry.exception)).length
  };
  return {
    metrics,
    primaryBreakdown: countBy(shifts, "status"),
    locationBreakdown: countBy(scheduled, "location"),
    payrollSummary: {
      regularHours: round2(sumBy(payableEntries, "regularHours")),
      overtimeHours: round2(sumBy(payableEntries, "overtimeHours")),
      grossPay: round2(sumBy(payableEntries, "grossPay"))
    },
    submittedSummary: {
      count: submittedEntries.length,
      regularHours: round2(sumBy(submittedEntries, "regularHours")),
      overtimeHours: round2(sumBy(submittedEntries, "overtimeHours")),
      grossPay: round2(sumBy(submittedEntries, "grossPay"))
    },
    activity: [...state.activity].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
  };
}

export function shapeState(state) {
  const normalized = normalizeState(state);
  return {
    ...clone(normalized),
    analytics: computeAnalytics(normalized),
    config: publicConfig()
  };
}

export function toCsv(rows) {
  const normalizedRows = rows.map((row) => flatten(row));
  const columns = Array.from(normalizedRows.reduce((set, row) => {
    for (const key of Object.keys(row)) set.add(key);
    return set;
  }, new Set()));
  if (!columns.length) return "\n";
  const lines = [columns.map(csvCell).join(",")];
  for (const row of normalizedRows) lines.push(columns.map((column) => csvCell(row[column])).join(","));
  return `${lines.join("\n")}\n`;
}

export function exportSnapshot(state) {
  const snapshot = clone(normalizeState(state));
  snapshot.exportedAt = nowIso();
  snapshot.product = APP_CONFIG.slug;
  snapshot.schemaVersion = APP_CONFIG.schemaVersion;
  return snapshot;
}

export function importSnapshot(state, snapshot) {
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return result(["Workspace import must be a JSON object."]);
  if (snapshot.product !== APP_CONFIG.slug) return result([`Workspace import product must be ${APP_CONFIG.slug}.`]);
  if (snapshot.schemaVersion !== APP_CONFIG.schemaVersion) return result([`Workspace import schemaVersion must be ${APP_CONFIG.schemaVersion}.`]);
  if (!Array.isArray(snapshot.activity)) return result(["Workspace import must include the complete activity array."]);
  if (!snapshot.session || typeof snapshot.session !== "object" || Array.isArray(snapshot.session)) return result(["Workspace import must include a session object."]);
  if (!snapshot.workspace || typeof snapshot.workspace !== "object" || Array.isArray(snapshot.workspace)) return result(["Workspace import must include a workspace object."]);
  const missing = collectionKeys().filter((key) => !Array.isArray(snapshot[key]));
  if (missing.length) return result([`Workspace import is missing collections: ${missing.join(", ")}.`]);
  const candidate = {
    session: clone(snapshot.session),
    workspace: clone(snapshot.workspace),
    activity: clone(snapshot.activity)
  };
  for (const key of collectionKeys()) candidate[key] = clone(snapshot[key]);

  const errors = [];
  validateImportedRoot(candidate, errors);
  if (collectionKeys().some((key) => candidate[key].length > 0) && candidate.activity.length === 0) {
    errors.push("A populated workspace import must include non-empty activity history.");
  }
  const workspaceValidation = validateWorkspace(candidate.workspace, candidate);
  if (!workspaceValidation.ok) errors.push(...workspaceValidation.errors);
  else candidate.workspace = { ...candidate.workspace, ...workspaceValidation.value };

  for (const collection of APP_CONFIG.collections) {
    const ids = new Set();
    for (const row of candidate[collection.key]) {
      if (!row || typeof row !== "object" || Array.isArray(row)) {
        errors.push(`${collection.singular} rows must be JSON objects.`);
        continue;
      }
      row.id = clean(row.id);
      if (!isSafeId(row.id)) errors.push(`${collection.singular} ID must use 1-128 letters, numbers, underscores, or hyphens.`);
      if (ids.has(row.id)) errors.push(`${collection.label} contains duplicate ID ${row.id}.`);
      ids.add(row.id);
      validateImportedRecordTimestamps(collection.singular, row, errors);
    }
  }
  for (const collection of APP_CONFIG.collections) {
    for (const row of candidate[collection.key]) {
      if (!row || typeof row !== "object" || Array.isArray(row)) continue;
      const archived = Boolean(row.archivedAt);
      const validation = validateEntity(candidate, collection.key, row, row, { allowArchivedRelations: archived, archived });
      if (!validation.ok) errors.push(...validation.errors.map((message) => `${collection.singular} ${row.id}: ${message}`));
      else Object.assign(row, validation.value);
      if (collection.key === "timeEntries") validateImportedTimeCalculation(candidate, row, errors);
    }
  }
  validateExistingFinalizedTimeEntries(state, candidate, errors);
  validateImportedActivity(candidate, errors);
  validateNewFrozenTimeEntries(state, candidate, errors);
  if (errors.length) return result(errors.slice(0, 30));

  recalculateDerived(candidate);
  for (const key of collectionKeys()) state[key] = candidate[key];
  state.workspace = candidate.workspace;
  state.activity = mergeActivityHistory(candidate.activity, state.activity);
  addActivity(state, "imported workspace backup", "workspace", state.workspace.id, {
    product: APP_CONFIG.slug,
    schemaVersion: APP_CONFIG.schemaVersion
  });
  return result([], shapeState(state));
}

function validateImportedRoot(candidate, errors) {
  candidate.workspace.id = clean(candidate.workspace.id);
  candidate.session.userId = clean(candidate.session.userId);
  candidate.session.employeeId = clean(candidate.session.employeeId);
  if (!isSafeId(candidate.workspace.id)) errors.push("Workspace ID must use 1-128 letters, numbers, underscores, or hyphens.");
  if (!isSafeId(candidate.session.userId)) errors.push("Session user ID must use 1-128 letters, numbers, underscores, or hyphens.");
  const userName = clean(candidate.session.userName);
  if (!userName || userName.length > 200) errors.push("Session user name must contain 1-200 characters.");
  if (!["employee", "manager", "administrator"].includes(candidate.session.role)) errors.push("Session role must be employee, manager, or administrator.");
  if (candidate.session.employeeId && !isSafeId(candidate.session.employeeId)) errors.push("Session employee ID is invalid.");
  validateStrictTimestamp("Workspace createdAt", candidate.workspace.createdAt, errors);
  validateStrictTimestamp("Workspace updatedAt", candidate.workspace.updatedAt, errors);
  if (validTimestamp(candidate.workspace.createdAt) && validTimestamp(candidate.workspace.updatedAt)
    && dateTime(candidate.workspace.updatedAt) < dateTime(candidate.workspace.createdAt)) {
    errors.push("Workspace updatedAt must not precede createdAt.");
  }
}

function validateImportedTimeCalculation(state, entry, errors) {
  if (!finalizedTimeStatuses.has(entry.status)) {
    entry.hourlyRateSnapshot = "";
    entry.overtimeThresholdSnapshot = "";
    entry.overtimeMultiplierSnapshot = "";
    entry.calculationFrozenAt = "";
    return;
  }
  const prefix = `Time entry ${entry.id}`;
  for (const field of ["regularHours", "overtimeHours", "grossPay", "hourlyRateSnapshot", "overtimeThresholdSnapshot", "overtimeMultiplierSnapshot"]) {
    if (!finiteStoredNumber(entry[field]) || Number(entry[field]) < 0) errors.push(`${prefix} requires a non-negative ${field} payroll snapshot.`);
    else entry[field] = Number(entry[field]);
  }
  if (!validTimestamp(entry.calculationFrozenAt)) errors.push(`${prefix} calculationFrozenAt must be a strict parseable ISO timestamp.`);
  if (finiteStoredNumber(entry.hourlyRateSnapshot) && Number(entry.hourlyRateSnapshot) > 1000) errors.push(`${prefix} hourlyRateSnapshot must be at most 1000.`);
  if (finiteStoredNumber(entry.overtimeThresholdSnapshot)
    && (Number(entry.overtimeThresholdSnapshot) < 1 || Number(entry.overtimeThresholdSnapshot) > 168)) {
    errors.push(`${prefix} overtimeThresholdSnapshot must be between 1 and 168.`);
  }
  if (finiteStoredNumber(entry.overtimeMultiplierSnapshot)
    && (Number(entry.overtimeMultiplierSnapshot) < 1 || Number(entry.overtimeMultiplierSnapshot) > 5)) {
    errors.push(`${prefix} overtimeMultiplierSnapshot must be between 1 and 5.`);
  }
  if (validTimestamp(entry.createdAt) && validTimestamp(entry.calculationFrozenAt)
    && dateTime(entry.calculationFrozenAt) < dateTime(entry.createdAt)) {
    errors.push(`${prefix} calculationFrozenAt must not precede createdAt.`);
  }
  if (!finiteStoredNumber(entry.regularHours) || !finiteStoredNumber(entry.overtimeHours)) return;
  const worked = calculateWorkedHours(entry);
  if (Math.abs(Number(entry.regularHours) + Number(entry.overtimeHours) - worked) > 0.01) errors.push(`${prefix} frozen hours must equal worked hours.`);
  if (["grossPay", "hourlyRateSnapshot", "overtimeMultiplierSnapshot"].every((field) => finiteStoredNumber(entry[field]))) {
    const expectedGross = round2(Number(entry.regularHours) * Number(entry.hourlyRateSnapshot)
      + Number(entry.overtimeHours) * Number(entry.hourlyRateSnapshot) * Number(entry.overtimeMultiplierSnapshot));
    if (Math.abs(Number(entry.grossPay) - expectedGross) > 0.01) errors.push(`${prefix} frozen gross pay does not match its rate snapshot.`);
  }
}

function validateImportedActivity(candidate, errors) {
  const ids = new Set();
  for (const event of candidate.activity) {
    if (!event || typeof event !== "object" || Array.isArray(event)) {
      errors.push("Activity events must be JSON objects.");
      continue;
    }
    event.id = clean(event.id);
    event.actor = clean(event.actor);
    event.action = clean(event.action);
    event.entityType = clean(event.entityType);
    event.entityId = clean(event.entityId);
    if (!isSafeId(event.id)) errors.push("Activity IDs must use 1-128 letters, numbers, underscores, or hyphens.");
    if (ids.has(event.id)) errors.push(`Activity contains duplicate ID ${event.id}.`);
    ids.add(event.id);
    if (!event.actor || event.actor.length > 200) errors.push(`Activity ${event.id} has an invalid actor.`);
    if (!event.action || event.action.length > 500) errors.push(`Activity ${event.id} has an invalid action.`);
    if (!activityEntityTypes.has(event.entityType)) errors.push(`Activity ${event.id} has an unsupported entity type.`);
    if (!isSafeId(event.entityId)) errors.push(`Activity ${event.id} has an invalid entity ID.`);
    if (!validTimestamp(event.createdAt)) errors.push(`Activity ${event.id} createdAt must be a strict parseable ISO timestamp.`);
    if (!event.metadata || typeof event.metadata !== "object" || Array.isArray(event.metadata)) errors.push(`Activity ${event.id} metadata must be an object.`);
  }
}

function validateImportedRecordTimestamps(label, row, errors) {
  validateStrictTimestamp(`${label} ${row.id} createdAt`, row.createdAt, errors);
  validateStrictTimestamp(`${label} ${row.id} updatedAt`, row.updatedAt, errors);
  if (row.archivedAt === null || row.archivedAt === "") row.archivedAt = null;
  else validateStrictTimestamp(`${label} ${row.id} archivedAt`, row.archivedAt, errors);
  if (validTimestamp(row.createdAt) && validTimestamp(row.updatedAt) && dateTime(row.updatedAt) < dateTime(row.createdAt)) {
    errors.push(`${label} ${row.id} updatedAt must not precede createdAt.`);
  }
  if (validTimestamp(row.createdAt) && validTimestamp(row.archivedAt) && dateTime(row.archivedAt) < dateTime(row.createdAt)) {
    errors.push(`${label} ${row.id} archivedAt must not precede createdAt.`);
  }
  if (validTimestamp(row.archivedAt) && validTimestamp(row.updatedAt) && dateTime(row.updatedAt) < dateTime(row.archivedAt)) {
    errors.push(`${label} ${row.id} updatedAt must not precede archivedAt.`);
  }
}

function validateStrictTimestamp(label, value, errors) {
  if (!validTimestamp(value)) errors.push(`${label} must be a strict parseable ISO timestamp.`);
}

function validateExistingFinalizedTimeEntries(current, candidate, errors) {
  const importedById = new Map((candidate.timeEntries || []).map((entry) => [entry.id, entry]));
  const fields = [
    "employeeId", "shiftId", "workDate", "location", "payPeriod", "clockIn", "clockOut", "breakMinutes",
    "regularHours", "overtimeHours", "grossPay", "hourlyRateSnapshot", "overtimeThresholdSnapshot",
    "overtimeMultiplierSnapshot", "calculationFrozenAt", "status", "exception", "notes", "createdAt"
  ];
  for (const existing of current.timeEntries || []) {
    if (!finalizedTimeStatuses.has(existing.status)) continue;
    const imported = importedById.get(existing.id);
    if (!imported) continue;
    for (const field of fields) {
      if (!sameStoredValue(existing[field], imported[field])) {
        errors.push(`Workspace import cannot alter existing finalized time entry ${existing.id} field ${field}.`);
      }
    }
  }
}

function validateNewFrozenTimeEntries(current, candidate, errors) {
  const existingFinalizedIds = new Set((current.timeEntries || [])
    .filter((entry) => finalizedTimeStatuses.has(entry.status))
    .map((entry) => entry.id));
  const actionsByEntity = new Map();
  for (const event of candidate.activity || []) {
    if (event?.entityType !== "timeEntries" || !isSafeId(event.entityId)) continue;
    if (!actionsByEntity.has(event.entityId)) actionsByEntity.set(event.entityId, new Set());
    actionsByEntity.get(event.entityId).add(event.action);
  }

  for (const entry of candidate.timeEntries || []) {
    if (!finalizedTimeStatuses.has(entry.status) || existingFinalizedIds.has(entry.id)) continue;
    const actions = actionsByEntity.get(entry.id) || new Set();
    const hasApproval = actions.has("approved time entry");
    const hasLock = actions.has("locked time entry for payroll");
    if (!hasApproval || (entry.status === "Locked" && !hasLock)) {
      errors.push(`New finalized time entry ${entry.id} requires corroborating approval${entry.status === "Locked" ? " and lock" : ""} activity.`);
    }
    if (!["regularHours", "overtimeHours", "overtimeThresholdSnapshot"].every((field) => finiteStoredNumber(entry[field]))) continue;

    const worked = calculateWorkedHours(entry);
    const threshold = Number(entry.overtimeThresholdSnapshot);
    const previous = priorImportedHoursAtFreeze(candidate, entry);
    const expectedRegular = round2(Math.min(worked, Math.max(0, threshold - previous)));
    const expectedOvertime = round2(Math.max(0, worked - expectedRegular));
    if (Math.abs(Number(entry.regularHours) - expectedRegular) > 0.01
      || Math.abs(Number(entry.overtimeHours) - expectedOvertime) > 0.01) {
      errors.push(`Time entry ${entry.id} frozen regular and overtime allocation does not match its source time and frozen policy.`);
    }
  }
}

function priorImportedHoursAtFreeze(state, entry) {
  const period = weekStartDate(entry.workDate, state.workspace?.weekStartsOn);
  const freezeTime = dateTime(entry.calculationFrozenAt);
  return round2((state.timeEntries || []).reduce((sum, other) => {
    if (other.id === entry.id || other.employeeId !== entry.employeeId || !overtimeAllocationStatuses.has(other.status)) return sum;
    if (weekStartDate(other.workDate, state.workspace?.weekStartsOn) !== period) return sum;
    if (validTimestamp(other.createdAt) && dateTime(other.createdAt) > freezeTime) return sum;
    if (validTimestamp(other.archivedAt) && dateTime(other.archivedAt) <= freezeTime) return sum;
    const otherOrder = String(other.clockIn || `${other.workDate}T00:00`);
    const entryOrder = String(entry.clockIn || `${entry.workDate}T00:00`);
    if (otherOrder > entryOrder || (otherOrder === entryOrder && String(other.id) > String(entry.id))) return sum;
    return sum + calculateWorkedHours(other);
  }, 0));
}

function mergeActivityHistory(imported, local) {
  const events = new Map();
  for (const event of imported || []) events.set(event.id, clone(event));
  for (const event of local || []) events.set(event.id, clone(event));
  return [...events.values()].sort((a, b) => {
    const timeOrder = String(b.createdAt).localeCompare(String(a.createdAt));
    return timeOrder || String(a.id).localeCompare(String(b.id));
  });
}

function sameStoredValue(left, right) {
  if (typeof left === "number" || typeof right === "number") {
    return finiteStoredNumber(left) && finiteStoredNumber(right) && Number(left) === Number(right);
  }
  return JSON.stringify(left ?? "") === JSON.stringify(right ?? "");
}

function validateCollectionRules(state, collectionKey, value, existing, errors, options = {}) {
  if (collectionKey === "employees") {
    const duplicate = activeRows(state, "employees").find((employee) => employee.id !== existing?.id && employee.email === value.email);
    if (duplicate) errors.push("Email must be unique among active employees.");
    ensureChronology(value.startDate, value.endDate, "End date", errors, true);
  }
  if (collectionKey === "shifts") {
    ensureChronology(value.startAt, value.endAt, "Shift end", errors);
    const elapsed = durationHours(value.startAt, value.endAt);
    if (Number.isFinite(elapsed) && Number(value.breakMinutes) / 60 >= elapsed) errors.push("Unpaid break must be shorter than the shift.");
    if (value.isOpen && value.employeeId) errors.push("An open shift cannot already have an assignee.");
    if (value.status === "Published" && !value.isOpen && !value.employeeId) errors.push("A published shift must be open or assigned.");
    if (value.employeeId && ["Draft", "Published"].includes(value.status)) {
      const employee = findActiveRow(state, "employees", value.employeeId);
      if (employee && employee.status !== "Active") errors.push("Assigned employee must have Active employment status.");
      if (employee && employee.role !== value.requiredRole) errors.push(`Assigned employee role must be ${value.requiredRole}.`);
      if (!options.archived) {
        const overlap = activeRows(state, "shifts").find((shift) => {
          if (shift.id === existing?.id || shift.employeeId !== value.employeeId || shift.status === "Cancelled") return false;
          return dateTime(shift.startAt) < dateTime(value.endAt) && dateTime(shift.endAt) > dateTime(value.startAt);
        });
        if (overlap) errors.push(`Assigned employee already has an overlapping shift: ${overlap.title}.`);
      }
    }
  }
  if (collectionKey === "timeEntries") {
    if (value.clockOut && !value.clockIn) errors.push("Clock in is required when clock out is recorded.");
    ensureChronology(value.clockIn, value.clockOut, "Clock out", errors);
    const elapsed = durationHours(value.clockIn, value.clockOut);
    if (Number.isFinite(elapsed) && Number(value.breakMinutes) / 60 >= elapsed) errors.push("Break must be shorter than worked time.");
    if (["Submitted", "Approved", "Locked"].includes(value.status) && (!value.clockIn || !value.clockOut)) errors.push(`${value.status} time entries require clock-in and clock-out timestamps.`);
    if (value.status === "Clocked in" && (!value.clockIn || value.clockOut)) errors.push("Clocked-in records require clock in and no clock out.");
    const clockInDate = localDateForDateTimeInput(value.clockIn, state.workspace?.timezone);
    if (value.clockIn && value.workDate && clockInDate !== value.workDate) errors.push(`Work date must match the clock-in calendar date in ${state.workspace?.timezone || "the workspace timezone"}.`);
    if (!options.archived && overtimeAllocationStatuses.has(value.status) && value.clockIn && value.clockOut) {
      const overlap = activeRows(state, "timeEntries").find((entry) => {
        if (entry.id === existing?.id || entry.employeeId !== value.employeeId || !overtimeAllocationStatuses.has(entry.status)) return false;
        if (!entry.clockIn || !entry.clockOut) return false;
        return dateTime(entry.clockIn) < dateTime(value.clockOut) && dateTime(entry.clockOut) > dateTime(value.clockIn);
      });
      if (overlap) errors.push(`Employee already has an overlapping payable time entry on ${overlap.workDate}.`);
    }
    if (value.shiftId) {
      const shift = findActiveRow(state, "shifts", value.shiftId);
      if (shift?.employeeId && shift.employeeId !== value.employeeId) errors.push("Time-entry employee must match the assigned shift employee.");
    }
  }
  if (collectionKey === "timeOffRequests") ensureChronology(value.startDate, value.endDate, "End date", errors, true);
  if (collectionKey === "availability") {
    ensureChronology(value.startTime, value.endTime, "Availability end", errors);
    ensureChronology(value.effectiveStart, value.effectiveEnd, "Effective end", errors, true);
  }
  if (collectionKey === "swapRequests") {
    if (value.requestedEmployeeId && value.requestedEmployeeId === value.offeredById) errors.push("Requested employee must differ from the employee offering the shift.");
    const shift = findActiveRow(state, "shifts", value.shiftId);
    if (shift && value.status === "Pending" && shift.employeeId !== value.offeredById) errors.push("Employee offering the swap must be the shift assignee.");
    if (shift && ["Completed", "Cancelled"].includes(shift.status)) errors.push("Completed or cancelled shifts cannot be swapped.");
  }
}

function normalizeField(field, raw, state, errors, context) {
  if (field.type === "number") {
    if (raw === "" || raw === null || raw === undefined) return "";
    const number = Number(raw);
    if (!Number.isFinite(number)) {
      errors.push(`${field.label} must be a number.`);
      return "";
    }
    if (field.min !== undefined && number < field.min) errors.push(`${field.label} must be at least ${field.min}.`);
    if (field.max !== undefined && number > field.max) errors.push(`${field.label} must be at most ${field.max}.`);
    return number;
  }
  if (field.type === "boolean") return raw === true || raw === "true" || raw === "on";
  if (field.type === "tags" || field.type === "multiselect") return [...new Set(arrayValue(raw).map(clean).filter(Boolean))];
  if (field.type === "select") {
    const value = clean(raw);
    if (!value && !field.required) return "";
    if (!field.options.includes(value)) errors.push(`${field.label} must be one of: ${field.options.join(", ")}.`);
    return value;
  }
  if (field.type === "workspaceOption") {
    const value = clean(raw);
    const options = arrayValue(state.workspace?.[field.workspaceField]);
    if (value && !options.includes(value)) errors.push(`${field.label} must match an active workspace ${field.workspaceField} value.`);
    return value;
  }
  if (field.type === "date") {
    const value = clean(raw);
    if (value && (!isoDatePattern.test(value) || !validDate(value))) errors.push(`${field.label} must be a valid YYYY-MM-DD date.`);
    return value;
  }
  if (field.type === "datetime") {
    const value = clean(raw);
    if (value && (!dateTimePattern.test(value) || !Number.isFinite(dateTime(value)))) errors.push(`${field.label} must be a valid ISO date and time.`);
    return value;
  }
  if (field.type === "time") {
    const value = clean(raw);
    if (value && !timePattern.test(value)) errors.push(`${field.label} must use 24-hour HH:MM format.`);
    return value;
  }
  if (field.type === "email") {
    const value = clean(raw).toLowerCase();
    if (value && !emailPattern.test(value)) errors.push(`${field.label} must be a valid email address.`);
    return value;
  }
  if (field.type === "url") {
    const value = clean(raw);
    if (value && !/^(https?:\/\/|file:\/\/|\/|\.\/|\.\.\/)/.test(value)) errors.push(`${field.label} must be a URL or local path.`);
    return value;
  }
  if (field.type === "relation") {
    const value = clean(raw);
    if (!value) return "";
    const sourceRows = context.allowArchivedRelations ? (state[field.collection] || []) : activeRows(state, field.collection);
    const rows = sourceRows.filter((row) => !(field.collection === context.collectionKey && row.id === context.currentId));
    if (!rows.some((row) => row.id === value)) {
      errors.push(`${field.label} must reference ${context.allowArchivedRelations ? "an existing" : "an active"} ${getCollectionConfig(field.collection).singular.toLowerCase()}.`);
    }
    return value;
  }
  const value = clean(raw);
  if (value.length > 5000) errors.push(`${field.label} must be 5,000 characters or fewer.`);
  return value;
}

function validateActionInput(state, action, payload) {
  const errors = [];
  const value = {};
  for (const field of action.inputFields || []) {
    value[field.name] = normalizeField(field, payload[field.name], state, errors, {});
    if (field.required && isEmptyValue(value[field.name])) errors.push(`${field.label} is required.`);
  }
  return result(errors, value);
}

function activeDependents(state, targetCollection, targetId) {
  const dependents = [];
  for (const collection of APP_CONFIG.collections) {
    const relationFields = collection.fields.filter((field) => field.type === "relation" && field.collection === targetCollection);
    for (const row of activeRows(state, collection.key)) {
      if (collection.key === targetCollection && row.id === targetId) continue;
      if (relationFields.some((field) => row[field.name] === targetId)) {
        dependents.push({ collection, label: row[collection.displayField] || row.id });
      }
    }
  }
  return dependents;
}

function findActiveRow(state, collectionKey, id) {
  return activeRows(state, collectionKey).find((row) => row.id === id);
}

function rowSummary(collection, row) {
  return { [collection.displayField]: row[collection.displayField] || row.id };
}

function replaceObject(target, source) {
  for (const key of Object.keys(target)) delete target[key];
  Object.assign(target, source);
}

function fieldLabel(collection, name) {
  return collection.fields.find((field) => field.name === name)?.label || name;
}

function arrayValue(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === "string") return raw.split(",").map((item) => item.trim()).filter(Boolean);
  return [];
}

function isEmptyValue(value) {
  return value === "" || value === null || value === undefined || (Array.isArray(value) && value.length === 0);
}

function ensureChronology(start, end, endLabel, errors, allowEqual = false) {
  if (!start || !end) return;
  const startValue = sortableTime(start);
  const endValue = sortableTime(end);
  if (!Number.isFinite(startValue) || !Number.isFinite(endValue)) return;
  if (allowEqual ? endValue < startValue : endValue <= startValue) errors.push(`${endLabel} must ${allowEqual ? "not precede" : "follow"} the start.`);
}

function sortableTime(value) {
  if (timePattern.test(value)) {
    const [hours, minutes] = value.split(":").map(Number);
    return hours * 60 + minutes;
  }
  if (isoDatePattern.test(value)) return Date.parse(`${value}T00:00:00Z`);
  return dateTime(value);
}

function durationHours(start, end) {
  if (!start || !end) return NaN;
  const startTime = dateTime(start);
  const endTime = dateTime(end);
  if (!Number.isFinite(startTime) || !Number.isFinite(endTime)) return NaN;
  return (endTime - startTime) / 3_600_000;
}

function dateTime(value) {
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : NaN;
}

function localDateForDateTimeInput(value, timeZone) {
  if (!value) return "";
  const source = String(value);
  if (!source.endsWith("Z") && !/[+-]\d{2}:\d{2}$/.test(source)) return source.slice(0, 10);
  return localDateInTimeZone(source, timeZone);
}

function validDate(value) {
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function validTimestamp(value) {
  if (typeof value !== "string") return false;
  const match = isoTimestampPattern.exec(value);
  if (!match || !validDate(`${match[1]}-${match[2]}-${match[3]}`)) return false;
  return Number.isFinite(dateTime(value));
}

function weekStartDate(value, startsOn = "Monday") {
  if (!isoDatePattern.test(value || "")) return "unknown";
  const date = new Date(`${value}T00:00:00Z`);
  const desired = startsOn === "Sunday" ? 0 : 1;
  const delta = (date.getUTCDay() - desired + 7) % 7;
  date.setUTCDate(date.getUTCDate() - delta);
  return date.toISOString().slice(0, 10);
}

function matchesWhere(row, where = {}) {
  return Object.entries(where).every(([field, expected]) => row[field] === expected);
}

function countBy(rows, field) {
  return rows.reduce((counts, row) => {
    const key = row[field] || "Unspecified";
    counts[key] = (counts[key] || 0) + 1;
    return counts;
  }, {});
}

function sumBy(rows, field) {
  return rows.reduce((sum, row) => sum + Number(row[field] || 0), 0);
}

function round2(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function finiteStoredNumber(value) {
  return value !== "" && value !== null && value !== undefined && Number.isFinite(Number(value));
}

function flatten(value, prefix = "", output = {}) {
  if (Array.isArray(value)) {
    output[prefix] = value.join("|");
    return output;
  }
  if (value && typeof value === "object") {
    for (const [key, nested] of Object.entries(value)) flatten(nested, prefix ? `${prefix}.${key}` : key, output);
    return output;
  }
  output[prefix] = value ?? "";
  return output;
}

function csvCell(value) {
  const source = String(value ?? "");
  const trimmed = source.trimStart();
  const dangerousFormula = /^[=+@]/.test(trimmed) || /^-(?:[^\d.]|$)/.test(trimmed);
  const text = dangerousFormula ? `'${source}` : source;
  if (/[",\n]/.test(text)) return `"${text.replaceAll('"', '""')}"`;
  return text;
}

function result(errors, value = null, status = 200) {
  return errors.length ? { ok: false, errors, status: status >= 400 ? status : 400 } : { ok: true, value, status };
}
