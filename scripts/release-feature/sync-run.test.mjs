import assert from "node:assert/strict";
import test from "node:test";

import { ReleaseFailure } from "./output.mjs";
import { POLICY } from "./policy.mjs";
import { waitForSyncWorkflow } from "./sync-run.mjs";

const SOURCE = "a".repeat(40);
const PLAN = {
  repository: { slug: "owner/my-fork" },
  source: { branch: "feature/example", sha: SOURCE },
  tag: "feature/example-1",
  lockRef: POLICY.lockRef
};
const TEST_POLICY = {
  ...POLICY,
  waitsMs: {
    ...POLICY.waitsMs,
    workflowDiscovery: 2000,
    syncWorkflow: 3000
  },
  pollingMs: { initial: 1000, maximum: 2000, heartbeat: 2000 }
};

function result(stdout = "") {
  return Object.freeze({
    command: "gh",
    args: [],
    code: 0,
    signal: null,
    stdout,
    stderr: "",
    timedOut: false,
    durationMs: 0
  });
}

function runRecord(overrides = {}) {
  return {
    databaseId: 123,
    workflowName: "Sync feature ref to main and deployment branches",
    headBranch: PLAN.tag,
    headSha: SOURCE,
    event: "push",
    status: "in_progress",
    conclusion: null,
    url: "https://example.com/runs/123",
    createdAt: "2026-12-27T00:00:00Z",
    attempt: 1,
    jobs: [],
    ...overrides
  };
}

function harness({ lists = [], views = [], failList = false } = {}) {
  const calls = [];
  const events = [];
  let current = 0;
  const listQueue = [...lists];
  const viewQueue = [...views];
  return {
    calls,
    events,
    options: {
      plan: PLAN,
      policy: TEST_POLICY,
      resumeCommand: "npm run release:feature -- --deployment-branches main=trunk",
      now: () => current,
      sleep: async (milliseconds) => {
        current += milliseconds;
      },
      emit: (event) => events.push(event),
      run: async (command, args) => {
        calls.push([command, ...args]);
        if (args[0] === "run" && args[1] === "list") {
          if (failList) {
            throw new Error("gh unavailable");
          }
          return result(JSON.stringify(listQueue.shift() ?? []));
        }
        if (args[0] === "run" && args[1] === "view") {
          return result(JSON.stringify(viewQueue.shift() ?? runRecord()));
        }
        if (args[0] === "run" && args[1] === "rerun") {
          return result("");
        }
        if (args[0] === "workflow" && args[1] === "run") {
          return result("");
        }
        throw new Error(`Unexpected command: ${command} ${args.join(" ")}`);
      }
    }
  };
}

test("waitForSyncWorkflow selects the newest matching run and watches it", async () => {
  const older = runRecord({ databaseId: 122 });
  const newer = runRecord({ databaseId: 124 });
  const wrongSha = runRecord({ databaseId: 125, headSha: "b".repeat(40) });
  const { calls, events, options } = harness({
    lists: [[older, wrongSha, newer]],
    views: [
      runRecord({ databaseId: 124, status: "in_progress" }),
      runRecord({ databaseId: 124, status: "completed", conclusion: "success" })
    ]
  });

  const outcome = await waitForSyncWorkflow(options);

  assert.equal(outcome.run.id, 124);
  assert.equal(outcome.dispatched, false);
  assert.equal(outcome.rerunFailedJobs, false);
  assert.equal(events.at(-1).type, "sync-workflow:success");
  assert.equal(calls.filter((call) => call[2] === "list").length, 1);
});

test("waitForSyncWorkflow dispatches once when no run appears", async () => {
  const { calls, options } = harness({
    lists: [[], [], [], [runRecord()]],
    views: [runRecord({ status: "completed", conclusion: "success" })]
  });

  const outcome = await waitForSyncWorkflow(options);

  assert.equal(outcome.dispatched, true);
  assert.deepEqual(outcome.stateChanged, [
    "sync workflow dispatched for feature/example-1"
  ]);
  assert.equal(
    calls.filter((call) => call[1] === "workflow" && call[2] === "run").length,
    1
  );
});

test("waitForSyncWorkflow reruns failed jobs once", async () => {
  const failed = runRecord({
    status: "completed",
    conclusion: "failure",
    jobs: [
      { name: "Prepare Main sync PR", status: "completed", conclusion: "failure" }
    ]
  });
  const { calls, options } = harness({
    lists: [[runRecord()]],
    views: [
      failed,
      runRecord({ status: "in_progress", attempt: 2 }),
      runRecord({ status: "completed", conclusion: "success", attempt: 2 })
    ]
  });

  const outcome = await waitForSyncWorkflow(options);

  assert.equal(outcome.rerunFailedJobs, true);
  assert.equal(calls.filter((call) => call[2] === "rerun").length, 1);
  assert.match(outcome.stateChanged.join(" "), /failed sync workflow jobs rerun/);
});

test("waitForSyncWorkflow fails after the rerun also fails", async () => {
  const failed = runRecord({
    status: "completed",
    conclusion: "failure",
    jobs: [
      { name: "Prepare Render sync PR", status: "completed", conclusion: "failure" }
    ]
  });
  const { calls, options } = harness({
    lists: [[runRecord()]],
    views: [failed, failed]
  });

  await assert.rejects(waitForSyncWorkflow(options), (error) => {
    assert.ok(error instanceof ReleaseFailure);
    assert.equal(error.stage, "workflow");
    assert.equal(error.exitCode, 5);
    assert.equal(error.code, "SYNC_WORKFLOW_RUN_FAILED");
    assert.match(error.instructions.join("\n"), /Do not recreate the release tag/);
    assert.match(error.instructions.join("\n"), /lock remains held/);
    assert.deepEqual(error.evidence.failedJobs, [
      "Prepare Render sync PR (failure)"
    ]);
    return true;
  });
  assert.equal(calls.filter((call) => call[2] === "rerun").length, 1);
});

test("waitForSyncWorkflow times out with run evidence", async () => {
  const { options } = harness({
    lists: [[runRecord()]],
    views: [runRecord(), runRecord(), runRecord()]
  });

  await assert.rejects(waitForSyncWorkflow(options), (error) => {
    assert.ok(error instanceof ReleaseFailure);
    assert.equal(error.code, "SYNC_WORKFLOW_TIMEOUT");
    assert.equal(error.evidence.runId, 123);
    assert.match(error.instructions.join("\n"), /approval-blocked/);
    return true;
  });
});

test("waitForSyncWorkflow wraps gh command failures", async () => {
  const { options } = harness({ failList: true });

  await assert.rejects(waitForSyncWorkflow(options), (error) => {
    assert.ok(error instanceof ReleaseFailure);
    assert.equal(error.code, "SYNC_WORKFLOW_COMMAND_FAILED");
    assert.match(error.instructions.join("\n"), /gh is authenticated/);
    return true;
  });
});

test("waitForSyncWorkflow forceDispatch ignores an existing run", async () => {
  const existing = runRecord({
    databaseId: 123,
    status: "completed",
    conclusion: "success"
  });
  const dispatched = runRecord({
    databaseId: 124,
    event: "workflow_dispatch",
    status: "completed",
    conclusion: "success"
  });
  const { calls, options } = harness({
    lists: [[existing], [existing], [existing, dispatched]],
    views: [dispatched]
  });

  const outcome = await waitForSyncWorkflow({ ...options, forceDispatch: true });

  assert.equal(outcome.run.id, 124);
  assert.equal(outcome.dispatched, true);
  assert.equal(
    calls.filter((call) => call[1] === "workflow" && call[2] === "run").length,
    1
  );
});
