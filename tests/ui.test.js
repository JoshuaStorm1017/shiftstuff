import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { buildCollectionExportUrl, rerenderPreservingControl } from "../public/ui-helpers.js";

test("timesheet export URLs preserve employee, status, and date filters", () => {
  const url = buildCollectionExportUrl("timeEntries", "csv", {
    employeeId: "emp_nia",
    status: "Approved",
    dateFrom: "2026-07-01",
    dateTo: "2026-07-31"
  });
  assert.equal(url, "/api/export/timeEntries.csv?employeeId=emp_nia&status=Approved&dateFrom=2026-07-01&dateTo=2026-07-31");
  assert.equal(buildCollectionExportUrl("employees", "json", { status: "Active" }), "/api/export/employees.json");
});

test("search rerenders restore focus and the text selection", () => {
  let rendered = false;
  let focused = false;
  let selection = null;
  const target = {
    dataset: {},
    matches: (selector) => selector === "[data-search]",
    selectionStart: 3,
    selectionEnd: 5
  };
  const replacement = {
    focus: () => { focused = true; },
    setSelectionRange: (start, end) => { selection = [start, end]; }
  };
  const documentRef = {
    querySelector: (selector) => {
      assert.equal(selector, "[data-search]");
      assert.equal(rendered, true);
      return replacement;
    }
  };
  assert.equal(rerenderPreservingControl(documentRef, target, () => { rendered = true; }), replacement);
  assert.equal(focused, true);
  assert.deepEqual(selection, [3, 5]);
});

test("browser templates escape imported IDs, encode routes, and require import confirmation", async () => {
  const source = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(source, /data-id="\$\{escapeAttr\(row\.id\)\}"/);
  assert.match(source, /encodeURIComponent\(id\)/);
  assert.match(source, /form\.elements\.confirmation\.value !== "IMPORT"/);
});
