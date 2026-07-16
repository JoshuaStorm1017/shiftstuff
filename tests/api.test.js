import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { APP_CONFIG } from "../server/config.js";
import { createDefaultState, exportSnapshot } from "../server/domain.js";
import { handleApi } from "../server/routes.js";

test("API persists calculated records, frozen approval, filtered export, and a versioned backup", async () => {
  const tempDir = await useTempData("shiftstuff-api-");
  try {
    const employeeResponse = await callApi("POST", "/api/employees", {
      name: "API Cashier", email: "api.cashier@example.test", phone: "555-0177", role: "Cashier", location: "Downtown", manager: "Morgan Lee", hourlyRate: 20, status: "Active", startDate: "2026-07-01", endDate: ""
    });
    assert.equal(employeeResponse.status, 201);
    const employee = employeeResponse.body.employees.find((item) => item.email === "api.cashier@example.test");
    assert.ok(employee?.id);

    const shiftResponse = await callApi("POST", "/api/shifts", {
      title: "API register close", location: "Downtown", requiredRole: "Cashier", employeeId: employee.id, isOpen: false, startAt: "2026-07-22T12:00", endAt: "2026-07-22T20:30", breakMinutes: 30, notes: "Close register and deposit drawer."
    });
    assert.equal(shiftResponse.status, 201);
    const shift = shiftResponse.body.shifts.find((item) => item.title === "API register close");
    assert.equal(shift.estimatedHours, 8);
    assert.equal(shift.estimatedCost, 160);
    assert.equal((await callApi("POST", "/api/actions/publish-shift", { id: shift.id })).status, 200);

    const timeResponse = await callApi("POST", "/api/timeEntries", {
      employeeId: employee.id, shiftId: shift.id, workDate: "2026-07-22", clockIn: "2026-07-22T12:00", clockOut: "2026-07-22T20:30", breakMinutes: 30, exception: "", notes: "Imported from local clock."
    });
    assert.equal(timeResponse.status, 201);
    const entry = timeResponse.body.timeEntries.find((item) => item.employeeId === employee.id);
    assert.equal(entry.grossPay, 160);
    assert.equal(entry.status, "Submitted");

    const approveResponse = await callApi("POST", "/api/actions/approve-time", { id: entry.id });
    assert.equal(approveResponse.status, 200);
    const approved = approveResponse.body.timeEntries.find((item) => item.id === entry.id);
    assert.equal(approved.status, "Approved");
    assert.equal(approved.hourlyRateSnapshot, 20);
    assert.ok(approved.calculationFrozenAt);

    const persisted = await callApi("GET", "/api/state");
    assert.equal(persisted.status, 200);
    assert.equal(persisted.headers["x-content-type-options"], "nosniff");
    assert.ok(persisted.body.activity.some((item) => item.action === "approved time entry" && item.entityId === entry.id));

    const csv = await callApi("GET", `/api/export/timeEntries.csv?employeeId=${employee.id}&status=Approved&dateFrom=2026-07-22&dateTo=2026-07-22`);
    assert.equal(csv.status, 200);
    assert.match(csv.text, new RegExp(entry.id));
    assert.doesNotMatch(csv.text, /tim_ava_mon/);

    const backup = await callApi("GET", "/api/export/all.json");
    assert.equal(backup.status, 200);
    assert.equal(JSON.parse(backup.text).schemaVersion, APP_CONFIG.schemaVersion);
  } finally {
    await releaseTempData(tempDir);
  }
});

test("API enforces JSON bodies, configured size limits, and domain relations", async () => {
  const tempDir = await useTempData("shiftstuff-api-errors-");
  try {
    const wrongType = await callApi("POST", "/api/employees", {}, { headers: { "content-type": "text/plain" } });
    assert.equal(wrongType.status, 415);

    const malformed = await callApi("POST", "/api/employees", undefined, { rawBody: "{bad json" });
    assert.equal(malformed.status, 400);
    assert.match(malformed.body.errors[0], /valid JSON/);

    process.env.SHIFTSTUFF_MAX_IMPORT_MB = "1";
    const oversized = await callApi("POST", "/api/import", undefined, { rawBody: "x".repeat(1_000_001) });
    assert.equal(oversized.status, 413);
    assert.match(oversized.body.errors[0], /configured 1 MB/);
    delete process.env.SHIFTSTUFF_MAX_IMPORT_MB;

    const invalidRelation = await callApi("POST", "/api/timeEntries", {
      employeeId: "emp_missing", shiftId: "", workDate: "2026-07-20", clockIn: "2026-07-20T09:00", clockOut: "2026-07-20T17:00", breakMinutes: 30, exception: "", notes: ""
    });
    assert.equal(invalidRelation.status, 400);
    assert.match(invalidRelation.body.errors.join(" "), /active employee/);
  } finally {
    delete process.env.SHIFTSTUFF_MAX_IMPORT_MB;
    await releaseTempData(tempDir);
  }
});

test("same-origin and fetch-site guards reject cross-origin state changes without mutation", async () => {
  const tempDir = await useTempData("shiftstuff-api-origin-");
  try {
    const ignoredHeaders = await callApi("GET", "/api/state", undefined, {
      headers: { "x-shiftstuff-actor": "Spoofed Employee", "x-shiftstuff-role": "employee", "x-shiftstuff-employee-id": "emp_nia" }
    });
    assert.equal(ignoredHeaders.body.session.role, "administrator");
    assert.ok(ignoredHeaders.body.employees.length > 1);

    const crossOrigin = await callApi("POST", "/api/actions/publish-shift", { id: "shf_inventory" }, {
      headers: { origin: "https://attacker.example", "content-type": "application/json" }
    });
    assert.equal(crossOrigin.status, 403);

    const crossSite = await callApi("POST", "/api/actions/publish-shift", { id: "shf_inventory" }, {
      headers: { origin: "http://local.test", "sec-fetch-site": "cross-site" }
    });
    assert.equal(crossSite.status, 403);

    const state = await callApi("GET", "/api/state");
    assert.equal(state.body.shifts.find((shift) => shift.id === "shf_inventory").status, "Draft");

    const sameOrigin = await callApi("POST", "/api/actions/publish-shift", { id: "shf_inventory" }, {
      headers: { origin: "http://local.test", "sec-fetch-site": "same-origin" }
    });
    assert.equal(sameOrigin.status, 200);
  } finally {
    await releaseTempData(tempDir);
  }
});

test("trusted proxy mode fails closed, scopes employees, gates roles, and records the proxy actor", async () => {
  const tempDir = await useTempData("shiftstuff-api-proxy-");
  process.env.SHIFTSTUFF_TRUST_PROXY_AUTH = "true";
  const proxyBase = {
    origin: "https://shift.example",
    "x-forwarded-proto": "https",
    "x-forwarded-host": "shift.example"
  };
  const employeeHeaders = {
    ...proxyBase,
    "x-shiftstuff-actor": "Nia Patel",
    "x-shiftstuff-role": "employee",
    "x-shiftstuff-employee-id": "emp_nia"
  };
  const managerHeaders = {
    ...proxyBase,
    "x-shiftstuff-actor": "Taylor Manager",
    "x-shiftstuff-role": "manager"
  };
  try {
    assert.equal((await callApi("GET", "/api/state")).status, 401);

    const employeeState = await callApi("GET", "/api/state", undefined, { headers: employeeHeaders });
    assert.equal(employeeState.status, 200);
    assert.equal(employeeState.body.session.authMode, "trusted-reverse-proxy");
    assert.deepEqual(employeeState.body.employees.map((employee) => employee.id), ["emp_nia"]);
    assert.ok(employeeState.body.timeEntries.every((entry) => entry.employeeId === "emp_nia"));
    assert.ok(employeeState.body.shifts.every((shift) => shift.isOpen || shift.employeeId === "emp_nia"));

    const personalCsv = await callApi("GET", "/api/export/timeEntries.csv?employeeId=emp_ava", undefined, { headers: employeeHeaders });
    assert.equal(personalCsv.status, 200);
    assert.match(personalCsv.text, /tim_nia/);
    assert.doesNotMatch(personalCsv.text, /tim_ava_/);
    assert.equal((await callApi("GET", "/api/export/employees.csv", undefined, { headers: employeeHeaders })).status, 403);
    assert.equal((await callApi("POST", "/api/actions/publish-shift", { id: "shf_inventory" }, { headers: employeeHeaders })).status, 403);

    const managerPublish = await callApi("POST", "/api/actions/publish-shift", { id: "shf_inventory" }, { headers: managerHeaders });
    assert.equal(managerPublish.status, 200);
    assert.equal(managerPublish.body.activity[0].actor, "Taylor Manager");

    const filtered = await callApi("GET", "/api/export/timeEntries.csv?employeeId=emp_nia&status=Submitted&dateFrom=2026-07-14&dateTo=2026-07-14", undefined, { headers: managerHeaders });
    assert.equal(filtered.status, 200);
    assert.match(filtered.text, /tim_nia/);
    assert.doesNotMatch(filtered.text, /tim_ava_/);
  } finally {
    delete process.env.SHIFTSTUFF_TRUST_PROXY_AUTH;
    await releaseTempData(tempDir);
  }
});

test("a valid exported workspace above the former 5 MB ceiling restores through the API", async () => {
  const tempDir = await useTempData("shiftstuff-api-large-import-");
  try {
    const snapshot = exportSnapshot(createDefaultState());
    const padding = "x".repeat(900);
    for (let index = 0; index < 6_000; index += 1) {
      snapshot.activity.push({
        id: `act_large_${index}`,
        actor: "Migration test",
        action: "retained historical scheduling event",
        entityType: "shifts",
        entityId: "shf_breakfast",
        metadata: { note: padding },
        createdAt: "2026-07-15T12:00:00.000Z"
      });
    }
    const body = JSON.stringify(snapshot);
    assert.ok(Buffer.byteLength(body) > 5_000_000);
    const imported = await callApi("POST", "/api/import", undefined, { rawBody: body });
    assert.equal(imported.status, 200);
    assert.equal(imported.body.activity.length, snapshot.activity.length + 1);

    const exported = await callApi("GET", "/api/export/all.json");
    assert.equal(exported.status, 200);
    assert.ok(Buffer.byteLength(exported.text) > 5_000_000);
  } finally {
    await releaseTempData(tempDir);
  }
});

async function useTempData(prefix) {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), prefix));
  process.env[APP_CONFIG.dataEnv] = path.join(tempDir, "workspace.json");
  return tempDir;
}

async function releaseTempData(tempDir) {
  delete process.env[APP_CONFIG.dataEnv];
  await rm(tempDir, { recursive: true, force: true });
}

async function callApi(method, pathname, body, options = {}) {
  const req = new TestRequest(method, body, options.rawBody || "", options.headers || {});
  const res = new TestResponse();
  await handleApi(req, res, new URL(pathname, "http://local.test"));
  return { status: res.status, headers: res.headers, text: res.text, body: parseJson(res.text) };
}

class TestRequest extends Readable {
  constructor(method, body, rawBody, headers) {
    super();
    this.method = method;
    this.headers = { host: "local.test" };
    for (const [name, value] of Object.entries(headers)) this.headers[name.toLowerCase()] = value;
    if (["POST", "PATCH", "PUT", "DELETE"].includes(method) && !this.headers["content-type"]) this.headers["content-type"] = "application/json";
    this.bodyText = rawBody || (body === undefined ? "" : JSON.stringify(body));
    this.sent = false;
  }

  _read() {
    if (this.sent) return this.push(null);
    this.sent = true;
    this.push(this.bodyText);
  }
}

class TestResponse {
  constructor() {
    this.status = 200;
    this.headers = {};
    this.text = "";
  }

  writeHead(status, headers = {}) {
    this.status = status;
    this.headers = headers;
  }

  end(chunk = "") {
    this.text += chunk;
  }
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
