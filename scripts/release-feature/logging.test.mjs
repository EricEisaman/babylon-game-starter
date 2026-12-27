import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { collectSecrets, createReleaseLog } from "./logging.mjs";
import { POLICY } from "./policy.mjs";

test("collectSecrets reads only secret-like environment values", () => {
  assert.deepEqual(
    collectSecrets({
      PATH: "/bin",
      GH_TOKEN: "12345678",
      API_KEY: "abcdefgh",
      PASSWORD: "short",
      OTHER_SECRET: "12345678"
    }),
    ["12345678", "abcdefgh"]
  );
});

test("createReleaseLog writes redacted JSON lines and applies retention", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "release-log-"));
  try {
    await writeFile(path.join(directory, "20260101T000000Z-old-1.log"), "old\n");
    await writeFile(path.join(directory, "20260102T000000Z-old-2.log"), "old\n");
    await writeFile(path.join(directory, "20260103T000000Z-old-3.log"), "old\n");
    await writeFile(path.join(directory, "notes.txt"), "keep\n");

    const log = await createReleaseLog({
      directory,
      tag: "feature/example-1",
      now: () => new Date("2026-12-27T12:00:00.000Z"),
      secrets: ["super-secret-value"],
      policy: { ...POLICY, logRetention: 2 }
    });
    log.write({
      stage: "preflight",
      type: "release:start",
      message: "token super-secret-value",
      evidence: { authorization: "Bearer super-secret-value" }
    });
    await log.flush();

    assert.equal(log.fileName, "20261227T120000Z-feature-example-1.log");
    const [line] = (await readFile(log.path, "utf8")).trim().split("\n");
    const record = JSON.parse(line);
    assert.equal(record.schemaVersion, 1);
    assert.equal(record.timestamp, "2026-12-27T12:00:00.000Z");
    assert.equal(record.type, "release:start");
    assert.equal(record.message, "token [redacted]");
    assert.equal(record.evidence.authorization, "[redacted]");
    assert.deepEqual((await readdir(directory)).sort(), [
      "20260103T000000Z-old-3.log",
      "20261227T120000Z-feature-example-1.log",
      "notes.txt"
    ]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("createReleaseLog reports write failures on flush", async () => {
  let appends = 0;
  const log = await createReleaseLog({
    directory: "/repo/.git/release-feature/logs",
    tag: "release",
    now: () => new Date("2026-12-27T12:00:00.000Z"),
    mkdir: async () => {},
    readdir: async () => [],
    rm: async () => {},
    appendFile: async () => {
      appends += 1;
      if (appends > 1) {
        throw new Error("disk full");
      }
    }
  });
  log.write({ type: "release:start", message: "start" });
  await assert.rejects(
    log.flush(),
    (error) => error.code === "LOG_WRITE_FAILED" && error.stage === "preflight"
  );
});
