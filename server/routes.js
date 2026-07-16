import { APP_CONFIG } from "./config.js";
import {
  applyWorkflowAction,
  archiveEntity,
  clone,
  collectionKeys,
  createEntity,
  exportSnapshot,
  getCollectionConfig,
  importSnapshot,
  isSafeId,
  restoreEntity,
  shapeState,
  toCsv,
  updateEntity,
  updateWorkspace
} from "./domain.js";
import { mutateDb, readDb } from "./store.js";

const collectionSet = new Set(collectionKeys());
const exportSet = new Set([...collectionSet, "activity"]);
const roles = new Set(["employee", "manager", "administrator"]);
const mutationMethods = new Set(["POST", "PATCH", "PUT", "DELETE"]);
const managerRoles = ["manager", "administrator"];
const employeeCreateOwners = {
  timeEntries: "employeeId",
  timeOffRequests: "employeeId",
  availability: "employeeId",
  swapRequests: "offeredById"
};
const employeeActions = new Set(["clock-in", "clock-out", "submit-time", "cancel-leave", "cancel-swap"]);
const securityHeaders = {
  "cache-control": "no-store",
  "content-security-policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY"
};

export async function handleApi(req, res, url) {
  try {
    if (mutationMethods.has(req.method)) enforceRequestIntegrity(req);
    const initialDb = await readDb();
    const actor = resolveActor(req, initialDb);

    if (req.method === "GET" && url.pathname === "/api/state") {
      return sendJson(res, 200, shapeForActor(initialDb, actor));
    }

    if (req.method === "GET" && url.pathname === "/api/export/all.json") {
      requireRole(actor, managerRoles, "Full workspace exports require a manager or administrator.");
      return download(res, `${APP_CONFIG.slug}-workspace.json`, "application/json", `${JSON.stringify(exportSnapshot(initialDb), null, 2)}\n`);
    }

    const exportMatch = url.pathname.match(/^\/api\/export\/([a-zA-Z0-9]+)\.(json|csv)$/);
    if (req.method === "GET" && exportMatch) {
      const [, collectionKey, format] = exportMatch;
      if (!exportSet.has(collectionKey)) throw new RequestError("Export collection is not supported.", 400);
      const rows = exportRows(initialDb, actor, collectionKey, url.searchParams);
      const personal = actor.role === "employee" && collectionKey === "timeEntries";
      const stem = `${APP_CONFIG.slug}-${personal ? "personal-" : ""}${collectionKey}`;
      if (format === "json") return download(res, `${stem}.json`, "application/json", `${JSON.stringify(rows, null, 2)}\n`);
      return download(res, `${stem}.csv`, "text/csv", toCsv(rows));
    }

    if (req.method === "POST" && url.pathname === "/api/import") {
      requireRole(actor, ["administrator"], "Workspace imports require an administrator.");
      const body = await readJson(req);
      return await mutate(res, actor, async (db) => importSnapshot(db, body));
    }

    if (req.method === "PATCH" && url.pathname === "/api/workspace") {
      requireRole(actor, ["administrator"], "Workspace settings require an administrator.");
      const body = await readJson(req);
      return await mutate(res, actor, async (db) => updateWorkspace(db, body));
    }

    const actionMatch = url.pathname.match(/^\/api\/actions\/([^/]+)$/);
    if (req.method === "POST" && actionMatch) {
      const actionKey = decodeURIComponentSafe(actionMatch[1], "workflow action");
      const body = await readJson(req);
      return await mutate(res, actor, async (db) => {
        authorizeAction(db, actor, actionKey, body);
        return applyWorkflowAction(db, actionKey, body);
      });
    }

    const collectionRoot = url.pathname.match(/^\/api\/([a-zA-Z0-9]+)$/);
    if (collectionRoot && req.method === "POST" && collectionSet.has(collectionRoot[1])) {
      const collectionKey = collectionRoot[1];
      const body = await readJson(req);
      return await mutate(res, actor, async (db) => createEntity(db, collectionKey, authorizeCreate(actor, collectionKey, body)));
    }

    const itemMatch = url.pathname.match(/^\/api\/([a-zA-Z0-9]+)\/([^/]+)(?:\/(archive|restore))?$/);
    if (itemMatch && collectionSet.has(itemMatch[1])) {
      const [, collectionKey, encodedId, operation] = itemMatch;
      const id = decodeEntityId(encodedId);
      if (req.method === "PATCH" && !operation) {
        const body = await readJson(req);
        return await mutate(res, actor, async (db) => {
          authorizeUpdate(db, actor, collectionKey, id);
          return updateEntity(db, collectionKey, id, body);
        });
      }
      if (req.method === "POST" && operation === "archive") {
        requireRole(actor, managerRoles, "Archiving records requires a manager or administrator.");
        return await mutate(res, actor, async (db) => archiveEntity(db, collectionKey, id));
      }
      if (req.method === "POST" && operation === "restore") {
        requireRole(actor, managerRoles, "Restoring records requires a manager or administrator.");
        return await mutate(res, actor, async (db) => restoreEntity(db, collectionKey, id));
      }
      if (req.method === "GET" && !operation) {
        const scoped = shapeForActor(initialDb, actor);
        const row = (scoped[collectionKey] || []).find((item) => item.id === id);
        if (!row) return sendJson(res, 404, { errors: [`${getCollectionConfig(collectionKey).singular} was not found.`] });
        return sendJson(res, 200, row);
      }
    }

    return sendJson(res, 404, { errors: ["Route was not found."] });
  } catch (error) {
    if (error instanceof RequestError) return sendJson(res, error.status, { errors: [error.message] });
    console.error(error);
    return sendJson(res, 500, { errors: ["Unexpected server error."] });
  }
}

export function trustedProxyAuthEnabled() {
  return /^(?:1|true|yes)$/i.test(String(process.env.SHIFTSTUFF_TRUST_PROXY_AUTH || ""));
}

export function maxRequestBytes() {
  const configured = Number(process.env.SHIFTSTUFF_MAX_IMPORT_MB || 100);
  const megabytes = Number.isFinite(configured) && configured >= 1 && configured <= 512 ? configured : 100;
  return Math.floor(megabytes * 1_000_000);
}

export async function readJson(req) {
  let body = "";
  let bytes = 0;
  const limit = maxRequestBytes();
  for await (const chunk of req) {
    bytes += Buffer.byteLength(chunk);
    if (bytes > limit) throw new RequestError(`Request body exceeds the configured ${limit / 1_000_000} MB limit.`, 413);
    body += chunk;
  }
  if (!body.trim()) return {};
  try {
    return JSON.parse(body);
  } catch {
    throw new RequestError("Request body must contain valid JSON.", 400);
  }
}

export function sendJson(res, status, payload) {
  res.writeHead(status, { ...securityHeaders, "content-type": "application/json; charset=utf-8" });
  res.end(`${JSON.stringify(payload)}\n`);
}

function enforceRequestIntegrity(req) {
  const contentType = header(req, "content-type").split(";", 1)[0].trim().toLowerCase();
  if (contentType !== "application/json") throw new RequestError("State-changing requests require Content-Type: application/json.", 415);
  const fetchSite = header(req, "sec-fetch-site").toLowerCase();
  if (fetchSite && !["same-origin", "none"].includes(fetchSite)) throw new RequestError("Cross-origin state-changing requests are forbidden.", 403);
  const origin = header(req, "origin");
  if (!origin) return;
  let supplied;
  try {
    supplied = new URL(origin).origin;
  } catch {
    throw new RequestError("Request Origin is invalid.", 403);
  }
  if (supplied !== expectedOrigin(req)) throw new RequestError("Cross-origin state-changing requests are forbidden.", 403);
}

function expectedOrigin(req) {
  const trustProxy = trustedProxyAuthEnabled();
  const forwardedProto = trustProxy ? header(req, "x-forwarded-proto").split(",", 1)[0].trim() : "";
  const forwardedHost = trustProxy ? header(req, "x-forwarded-host").split(",", 1)[0].trim() : "";
  const protocol = forwardedProto || (req.socket?.encrypted ? "https" : "http");
  const host = forwardedHost || header(req, "host");
  try {
    return new URL(`${protocol}://${host}`).origin;
  } catch {
    throw new RequestError("Request host is invalid.", 400);
  }
}

function resolveActor(req, db) {
  if (!trustedProxyAuthEnabled()) {
    const role = roles.has(db.session?.role) ? db.session.role : "administrator";
    return {
      userId: isSafeId(db.session?.userId) ? db.session.userId : "usr_local",
      userName: cleanHeaderValue(db.session?.userName) || "Local Administrator",
      role,
      employeeId: isSafeId(db.session?.employeeId) ? db.session.employeeId : "",
      authMode: "loopback-local"
    };
  }

  const userName = cleanHeaderValue(header(req, "x-shiftstuff-actor"));
  const role = header(req, "x-shiftstuff-role").trim().toLowerCase();
  const employeeId = header(req, "x-shiftstuff-employee-id").trim();
  const suppliedUserId = header(req, "x-shiftstuff-user-id").trim();
  if (!userName || !roles.has(role)) throw new RequestError("Trusted proxy identity headers are required.", 401);
  if (userName.length > 200) throw new RequestError("Trusted proxy actor is too long.", 400);
  if (employeeId && !isSafeId(employeeId)) throw new RequestError("Trusted proxy employee ID is invalid.", 400);
  if (role === "employee" && !employeeId) throw new RequestError("Employee proxy identities require X-ShiftStuff-Employee-Id.", 401);
  if (employeeId && !(db.employees || []).some((employee) => employee.id === employeeId && !employee.archivedAt)) {
    throw new RequestError("Trusted proxy employee identity does not match an active employee.", 403);
  }
  if (suppliedUserId && !isSafeId(suppliedUserId)) throw new RequestError("Trusted proxy user ID is invalid.", 400);
  return {
    userId: suppliedUserId || `proxy_${employeeId || role}`,
    userName,
    role,
    employeeId,
    authMode: "trusted-reverse-proxy"
  };
}

function shapeForActor(db, actor) {
  const scoped = clone(db);
  scoped.session = clone(actor);
  if (actor.role !== "employee") return shapeState(scoped);

  scoped.employees = scoped.employees.filter((row) => row.id === actor.employeeId);
  scoped.shifts = scoped.shifts.filter((row) => row.isOpen || row.employeeId === actor.employeeId);
  scoped.timeEntries = scoped.timeEntries.filter((row) => row.employeeId === actor.employeeId);
  scoped.timeOffRequests = scoped.timeOffRequests.filter((row) => row.employeeId === actor.employeeId);
  scoped.availability = scoped.availability.filter((row) => row.employeeId === actor.employeeId);
  scoped.swapRequests = scoped.swapRequests.filter((row) => row.offeredById === actor.employeeId || row.requestedEmployeeId === actor.employeeId);
  const visibleIds = new Map(collectionKeys().map((key) => [key, new Set(scoped[key].map((row) => row.id))]));
  scoped.activity = scoped.activity.filter((event) => visibleIds.get(event.entityType)?.has(event.entityId));
  return shapeState(scoped);
}

function exportRows(db, actor, collectionKey, searchParams) {
  if (actor.role === "employee") {
    if (collectionKey !== "timeEntries") throw new RequestError("Employees may export only their personal timesheet.", 403);
  } else {
    requireRole(actor, managerRoles, "Collection exports require a manager or administrator.");
  }
  let rows = clone(db[collectionKey] || []);
  if (collectionKey !== "timeEntries") return rows;
  const filters = readTimeEntryFilters(searchParams);
  if (actor.role === "employee") filters.employeeId = actor.employeeId;
  return rows.filter((row) => {
    if (filters.employeeId && row.employeeId !== filters.employeeId) return false;
    if (filters.status && row.status !== filters.status) return false;
    if (filters.dateFrom && row.workDate < filters.dateFrom) return false;
    if (filters.dateTo && row.workDate > filters.dateTo) return false;
    return true;
  });
}

function readTimeEntryFilters(searchParams) {
  const employeeId = searchParams.get("employeeId") || "";
  const status = searchParams.get("status") || "";
  const dateFrom = searchParams.get("dateFrom") || "";
  const dateTo = searchParams.get("dateTo") || "";
  if (employeeId && !isSafeId(employeeId)) throw new RequestError("Export employee filter is invalid.", 400);
  const statuses = getCollectionConfig("timeEntries").fields.find((field) => field.name === "status").options;
  if (status && !statuses.includes(status)) throw new RequestError("Export status filter is invalid.", 400);
  if (dateFrom && !validIsoDate(dateFrom)) throw new RequestError("Export start date is invalid.", 400);
  if (dateTo && !validIsoDate(dateTo)) throw new RequestError("Export end date is invalid.", 400);
  if (dateFrom && dateTo && dateFrom > dateTo) throw new RequestError("Export start date must not follow end date.", 400);
  return { employeeId, status, dateFrom, dateTo };
}

function authorizeCreate(actor, collectionKey, body) {
  if (managerRoles.includes(actor.role)) return body;
  const ownerField = employeeCreateOwners[collectionKey];
  if (actor.role !== "employee" || !ownerField) throw new RequestError("This record requires a manager or administrator.", 403);
  if (body[ownerField] && body[ownerField] !== actor.employeeId) throw new RequestError("Employees may create records only for themselves.", 403);
  return { ...body, [ownerField]: actor.employeeId };
}

function authorizeUpdate(db, actor, collectionKey, id) {
  if (managerRoles.includes(actor.role)) return;
  if (actor.role !== "employee") throw new RequestError("Updating records requires an authenticated role.", 403);
  const row = (db[collectionKey] || []).find((item) => item.id === id && !item.archivedAt);
  const owned = collectionKey === "swapRequests"
    ? row?.offeredById === actor.employeeId
    : ["timeEntries", "timeOffRequests", "availability"].includes(collectionKey) && row?.employeeId === actor.employeeId;
  if (!owned) throw new RequestError("Employees may update only their own eligible records.", 403);
  if (collectionKey === "timeEntries" && !["Draft", "Rejected"].includes(row.status)) throw new RequestError("Submitted and finalized time entries must use workflow transitions.", 403);
  if (collectionKey === "timeOffRequests" && row.status !== "Pending") throw new RequestError("Only pending time-off requests may be edited by employees.", 403);
  if (collectionKey === "swapRequests" && row.status !== "Pending") throw new RequestError("Only pending swap requests may be edited by employees.", 403);
}

function authorizeAction(db, actor, actionKey, payload) {
  const action = APP_CONFIG.actions.find((item) => item.key === actionKey);
  if (!action) return;
  if (managerRoles.includes(actor.role)) return;
  if (actor.role !== "employee" || !employeeActions.has(actionKey)) throw new RequestError("This workflow action requires a manager or administrator.", 403);
  const id = String(payload.id || "").trim();
  if (!isSafeId(id)) throw new RequestError("Workflow record ID is invalid.", 400);
  const row = (db[action.collection] || []).find((item) => item.id === id && !item.archivedAt);
  const owned = action.collection === "swapRequests" ? row?.offeredById === actor.employeeId : row?.employeeId === actor.employeeId;
  if (!owned) throw new RequestError("Employees may run workflow actions only on their own records.", 403);
}

function requireRole(actor, allowed, message) {
  if (!allowed.includes(actor.role)) throw new RequestError(message, 403);
}

async function mutate(res, actor, mutator) {
  const result = await mutateDb(async (db) => {
    const persistedSession = db.session;
    db.session = clone(actor);
    try {
      const domainResult = await mutator(db);
      if (!domainResult.ok) return domainResult;
      return { ...domainResult, value: shapeForActor(db, actor) };
    } finally {
      db.session = persistedSession;
    }
  });
  if (!result.ok) return sendJson(res, result.status || 400, { errors: result.errors });
  return sendJson(res, result.status || 200, result.value);
}

function decodeEntityId(value) {
  const id = decodeURIComponentSafe(value, "record ID");
  if (!isSafeId(id)) throw new RequestError("Record ID is invalid.", 400);
  return id;
}

function decodeURIComponentSafe(value, label) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw new RequestError(`${label} is invalid.`, 400);
  }
}

function cleanHeaderValue(value) {
  return String(value || "").replace(/[\r\n\0]/g, "").trim();
}

function header(req, name) {
  const value = req.headers?.[name];
  return Array.isArray(value) ? value[0] || "" : String(value || "");
}

function validIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

class RequestError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

function download(res, filename, contentType, body) {
  res.writeHead(200, {
    ...securityHeaders,
    "content-type": `${contentType}; charset=utf-8`,
    "content-disposition": `attachment; filename="${filename}"`
  });
  res.end(body);
}
