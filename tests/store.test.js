import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { APP_CONFIG } from "../server/config.js";
import { createDefaultState } from "../server/domain.js";
import { dataFilePath, mutateDb, readDb, writeDb } from "../server/store.js";

test("atomic local persistence round-trips records and serializes concurrent mutations", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "shiftstuff-store-"));
  process.env[APP_CONFIG.dataEnv] = path.join(tempDir, "nested", "workspace.json");
  try {
    const state = createDefaultState();
    await writeDb(state);
    assert.equal(dataFilePath(), process.env[APP_CONFIG.dataEnv]);

    const persisted = await readDb();
    assert.equal(persisted.employees.length, state.employees.length);
    assert.equal(persisted.timeEntries.find((entry) => entry.id === "tim_ava_fri").overtimeHours, 6);

    await Promise.all([
      mutateDb(async (db) => {
        db.workspace.organizationName = "First serialized write";
        return { ok: true, value: db, status: 200 };
      }),
      mutateDb(async (db) => {
        db.workspace.organizationName = "Second serialized write";
        return { ok: true, value: db, status: 200 };
      })
    ]);
    const finalState = await readDb();
    assert.equal(finalState.workspace.organizationName, "Second serialized write");

    const diskJson = JSON.parse(await readFile(process.env[APP_CONFIG.dataEnv], "utf8"));
    assert.equal(diskJson.workspace.organizationName, "Second serialized write");
  } finally {
    delete process.env[APP_CONFIG.dataEnv];
    await rm(tempDir, { recursive: true, force: true });
  }
});
