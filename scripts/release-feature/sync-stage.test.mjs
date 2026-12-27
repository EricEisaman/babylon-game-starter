import assert from "node:assert/strict";
import test from "node:test";

import { ReleaseFailure } from "./output.mjs";
import { runSyncStage } from "./sync-stage.mjs";

const PLAN = {
  repository: { slug: "owner/my-fork" },
  tag: "feature/example-1",
  source: { sha: "a".repeat(40) }
};

function workflowOutcome(stateChanged) {
  return Object.freeze({
    run: Object.freeze({ id: 123, status: "completed", conclusion: "success" }),
    dispatched: false,
    rerunFailedJobs: false,
    stateChanged: Object.freeze(stateChanged)
  });
}

function mergeOutcome(stateChanged) {
  return Object.freeze({
    targets: Object.freeze([{ role: "main", status: "merged" }]),
    stateChanged: Object.freeze(stateChanged)
  });
}

function harness({ workflowOutcomes, mergeOutcomes }) {
  const calls = [];
  const workflowQueue = [...workflowOutcomes];
  const mergeQueue = [...mergeOutcomes];
  return {
    calls,
    options: {
      run: async () => {},
      plan: PLAN,
      stateChanged: ["published tag"],
      waitForSyncWorkflow: async (options) => {
        calls.push({
          kind: "workflow",
          forceDispatch: options.forceDispatch === true,
          stateChanged: [...options.stateChanged]
        });
        const outcome = workflowQueue.shift();
        if (outcome instanceof Error) {
          throw outcome;
        }
        return outcome;
      },
      mergeSyncPullRequests: async (options) => {
        calls.push({
          kind: "merge",
          stateChanged: [...options.stateChanged]
        });
        const outcome = mergeQueue.shift();
        if (outcome instanceof Error) {
          throw outcome;
        }
        return outcome;
      }
    }
  };
}

test("runSyncStage waits for workflow then merges with threaded state", async () => {
  const { calls, options } = harness({
    workflowOutcomes: [workflowOutcome(["published tag", "workflow done"])],
    mergeOutcomes: [mergeOutcome(["published tag", "workflow done", "merged main"])]
  });

  const outcome = await runSyncStage(options);

  assert.equal(outcome.retried, false);
  assert.deepEqual(calls, [
    {
      kind: "workflow",
      forceDispatch: false,
      stateChanged: ["published tag"]
    },
    {
      kind: "merge",
      stateChanged: ["published tag", "workflow done"]
    }
  ]);
  assert.deepEqual(outcome.stateChanged, [
    "published tag",
    "workflow done",
    "merged main"
  ]);
});

test("runSyncStage force-dispatches once when a sync PR is missing", async () => {
  const missing = new ReleaseFailure({
    stage: "workflow",
    message: "No sync pull request appeared.",
    code: "SYNC_PR_NOT_FOUND",
    stateChanged: ["published tag", "reopened gh PR"]
  });
  const { calls, options } = harness({
    workflowOutcomes: [
      workflowOutcome(["published tag"]),
      workflowOutcome([
        "published tag",
        "reopened gh PR",
        "sync workflow dispatched"
      ])
    ],
    mergeOutcomes: [
      missing,
      mergeOutcome([
        "published tag",
        "reopened gh PR",
        "sync workflow dispatched",
        "merged main"
      ])
    ]
  });

  const outcome = await runSyncStage(options);

  assert.equal(outcome.retried, true);
  assert.deepEqual(
    calls.map((call) => call.kind),
    ["workflow", "merge", "workflow", "merge"]
  );
  assert.equal(calls[2].forceDispatch, true);
  assert.deepEqual(calls[2].stateChanged, ["published tag", "reopened gh PR"]);
});

test("runSyncStage does not retry a second missing PR failure", async () => {
  const missing = () =>
    new ReleaseFailure({
      stage: "workflow",
      message: "No sync pull request appeared.",
      code: "SYNC_PR_NOT_FOUND",
      stateChanged: ["published tag"]
    });
  const { calls, options } = harness({
    workflowOutcomes: [
      workflowOutcome(["published tag"]),
      workflowOutcome(["published tag", "sync workflow dispatched"])
    ],
    mergeOutcomes: [missing(), missing()]
  });

  await assert.rejects(runSyncStage(options), (error) => {
    assert.equal(error.code, "SYNC_PR_NOT_FOUND");
    return true;
  });
  assert.deepEqual(
    calls.map((call) => call.kind),
    ["workflow", "merge", "workflow", "merge"]
  );
});

test("runSyncStage does not retry merge conflicts", async () => {
  const conflict = new ReleaseFailure({
    stage: "merge",
    message: "Sync pull request conflicts.",
    code: "SYNC_PR_CONFLICT",
    stateChanged: ["published tag"]
  });
  const { calls, options } = harness({
    workflowOutcomes: [workflowOutcome(["published tag"])],
    mergeOutcomes: [conflict]
  });

  await assert.rejects(runSyncStage(options), (error) => {
    assert.equal(error.code, "SYNC_PR_CONFLICT");
    return true;
  });
  assert.deepEqual(
    calls.map((call) => call.kind),
    ["workflow", "merge"]
  );
});

test("runSyncStage does not merge when the workflow fails", async () => {
  const workflowFailure = new ReleaseFailure({
    stage: "workflow",
    message: "Sync workflow failed.",
    code: "SYNC_WORKFLOW_RUN_FAILED",
    stateChanged: ["published tag"]
  });
  const { calls, options } = harness({
    workflowOutcomes: [workflowFailure],
    mergeOutcomes: []
  });

  await assert.rejects(runSyncStage(options), (error) => {
    assert.equal(error.code, "SYNC_WORKFLOW_RUN_FAILED");
    return true;
  });
  assert.deepEqual(
    calls.map((call) => call.kind),
    ["workflow"]
  );
});
