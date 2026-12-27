import assert from "node:assert/strict";
import test from "node:test";

import {
  ReleaseFailure,
  createEventWriter,
  formatFailure,
  formatPlan,
  formatSuccess,
  logFileName,
  redactValue,
  selectLogsToDelete,
  shouldUseColor
} from "./output.mjs";

const plan = {
  dryRun: true,
  repository: { slug: "owner/renamed-fork" },
  remote: "origin",
  source: { branch: "feature/release-orchestration", sha: "a".repeat(40) },
  tag: "feature/release-orchestration-1",
  lockRef: "refs/release-locks/orchestration",
  targets: [
    { role: "main", branch: "trunk", urls: [] },
    {
      role: "gh",
      branch: "pages-live",
      urls: ["https://example.github.io/renamed-fork/"],
      deployWorkflow: "deploy-pages.yml"
    }
  ]
};

test("ReleaseFailure maps stage to policy exit code", () => {
  const failure = new ReleaseFailure({
    stage: "deploy",
    message: "Smoke marker is stale.",
    instructions: ["Check manual deploy.", "Rerun the same command."],
    evidence: { url: "https://example.com/", token: "secret" },
    stateChanged: ["main landed"]
  });
  assert.equal(failure.exitCode, 7);
  const text = formatFailure(failure);
  assert.match(text, /RELEASE FAILED/);
  assert.match(text, /Stage: deploy/);
  assert.match(text, /State changed: main landed/);
  assert.match(text, /token: \[redacted\]/);
  assert.match(text, /1\. Check manual deploy\./);
  assert.equal(text.includes("\u001b["), false);
});

test("color respects terminal environment and JSON mode", () => {
  assert.equal(shouldUseColor({ env: {}, isTTY: true }), true);
  assert.equal(shouldUseColor({ env: { NO_COLOR: "" }, isTTY: true }), false);
  assert.equal(shouldUseColor({ env: { TERM: "dumb" }, isTTY: true }), false);
  assert.equal(shouldUseColor({ env: {}, isTTY: true, json: true }), false);
  assert.equal(shouldUseColor({ env: { FORCE_COLOR: "1" }, isTTY: false }), true);
});

test("formatPlan shows locked release identity and targets", () => {
  const text = formatPlan(plan);
  assert.match(text, /DRY RUN RELEASE PLAN/);
  assert.match(text, /Repository: owner\/renamed-fork/);
  assert.match(text, /- gh: pages-live/);
  assert.match(text, /Deploy workflow: deploy-pages\.yml/);
});

test("formatSuccess distinguishes dry run completion", () => {
  const text = formatSuccess({ ...plan, smokeUrls: ["https://example.com/"] });
  assert.match(text, /DRY RUN COMPLETE/);
  assert.match(text, /Smoke URLs passed: 1/);
});

test("JSON events are versioned and redacted", () => {
  const lines = [];
  const writeEvent = createEventWriter({
    json: true,
    now: () => new Date("2026-12-27T12:00:00.000Z"),
    secrets: ["exact-secret"],
    write: (text) => lines.push(text)
  });
  writeEvent({
    type: "stage:start",
    stage: "preflight",
    message: "Checking exact-secret",
    authorization: "Bearer abc"
  });
  assert.deepEqual(JSON.parse(lines[0]), {
    schemaVersion: 1,
    timestamp: "2026-12-27T12:00:00.000Z",
    type: "stage:start",
    stage: "preflight",
    message: "Checking [redacted]",
    authorization: "[redacted]"
  });
});

test("human events and redactValue preserve structure", () => {
  const lines = [];
  const writeEvent = createEventWriter({ write: (text) => lines.push(text) });
  writeEvent({ type: "stage:start", stage: "lock", message: "Acquiring lock" });
  assert.equal(lines[0], "[lock] Acquiring lock\n");
  assert.deepEqual(redactValue({ nested: [{ password: "x" }] }), {
    nested: [{ password: "[redacted]" }]
  });
});

test("log names and retention are deterministic", () => {
  assert.equal(
    logFileName(
      new Date("2026-12-27T12:34:56.789Z"),
      "feature/release-orchestration-1"
    ),
    "20261227T123456Z-feature-release-orchestration-1.log"
  );
  assert.deepEqual(
    selectLogsToDelete(
      [
        "20261225T120000Z-a.log",
        "notes.txt",
        "20261227T120000Z-c.log",
        "20261226T120000Z-b.log"
      ],
      2
    ),
    ["20261225T120000Z-a.log"]
  );
});
