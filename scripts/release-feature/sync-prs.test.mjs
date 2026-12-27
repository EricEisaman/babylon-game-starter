import assert from "node:assert/strict";
import test from "node:test";

import { ReleaseFailure } from "./output.mjs";
import { POLICY } from "./policy.mjs";
import { mergeSyncPullRequests } from "./sync-prs.mjs";

const SOURCE = "a".repeat(40);
const MAIN_TARGET = "1".repeat(40);
const MAIN_SYNC = "2".repeat(40);
const MAIN_MERGE = "3".repeat(40);
const GH_TARGET = "4".repeat(40);
const GH_SYNC = "5".repeat(40);
const GH_MERGE = "6".repeat(40);
const PLAN = {
  repository: { owner: "owner", repo: "my-fork", slug: "owner/my-fork" },
  remote: "origin",
  source: { branch: "feature/example", sha: SOURCE },
  tag: "feature/example-1",
  lockRef: POLICY.lockRef,
  targets: [
    { role: "main", branch: "trunk", syncBranch: "sync/main/feature-example-1" },
    { role: "gh", branch: "pages-live", syncBranch: "sync/gh/feature-example-1" }
  ]
};
const TEST_POLICY = {
  ...POLICY,
  waitsMs: {
    ...POLICY.waitsMs,
    workflowDiscovery: 2000,
    prMerge: 5000
  },
  pollingMs: { initial: 1000, maximum: 2000, heartbeat: 2000 }
};

function result(stdout = "", code = 0) {
  return Object.freeze({
    command: "git",
    args: [],
    code,
    signal: null,
    stdout,
    stderr: "",
    timedOut: false,
    durationMs: 0
  });
}

function pullRequest(overrides = {}) {
  return {
    number: 10,
    url: "https://example.com/pull/10",
    state: "OPEN",
    isDraft: false,
    headRefName: "sync/main/feature-example-1",
    headRefOid: MAIN_SYNC,
    baseRefName: "trunk",
    baseRefOid: MAIN_TARGET,
    isCrossRepository: false,
    mergeable: "MERGEABLE",
    mergeStateStatus: "CLEAN",
    reviewDecision: null,
    statusCheckRollup: [],
    mergedAt: null,
    mergeCommit: null,
    ...overrides
  };
}

function harness(options = {}) {
  const calls = [];
  const events = [];
  let current = 0;
  const branchShas = new Map([
    ["trunk", MAIN_TARGET],
    ["sync/main/feature-example-1", MAIN_SYNC],
    ["pages-live", GH_TARGET],
    ["sync/gh/feature-example-1", GH_SYNC],
    ...(options.branchShas ?? [])
  ]);
  const pullRequests = new Map([
    ["trunk", [pullRequest()]],
    [
      "pages-live",
      [
        pullRequest({
          number: 11,
          url: "https://example.com/pull/11",
          headRefName: "sync/gh/feature-example-1",
          headRefOid: GH_SYNC,
          baseRefName: "pages-live",
          baseRefOid: GH_TARGET
        })
      ]
    ],
    ...(options.pullRequests ?? [])
  ]);
  const satisfiedShas = new Set(
    options.satisfiedShas ?? [MAIN_SYNC, GH_SYNC, MAIN_MERGE, GH_MERGE]
  );
  const mergeResults = new Map([
    [10, { base: "trunk", mergeSha: MAIN_MERGE }],
    [11, { base: "pages-live", mergeSha: GH_MERGE }]
  ]);

  return {
    calls,
    events,
    branchShas,
    pullRequests,
    options: {
      plan: options.plan ?? PLAN,
      policy: TEST_POLICY,
      resumeCommand: "npm run release:feature -- --deployment-branches main=trunk,gh=pages-live",
      now: () => current,
      sleep: async (milliseconds) => {
        current += milliseconds;
      },
      emit: (event) => events.push(event),
      inspectTargetState: async ({ target, commitSha }) => ({
        role: target.role,
        satisfied: satisfiedShas.has(commitSha),
        problems: satisfiedShas.has(commitSha)
          ? []
          : [{ code: "TEST_MISMATCH", message: "test target mismatch" }]
      }),
      run: async (command, args) => {
        calls.push([command, ...args]);
        if (command === "git" && args[0] === "ls-remote") {
          const lines = args
            .slice(3)
            .map((ref) => ref.replace("refs/heads/", ""))
            .filter((branch) => branchShas.has(branch))
            .map((branch) => `${branchShas.get(branch)}\trefs/heads/${branch}`);
          return result(lines.length ? `${lines.join("\n")}\n` : "");
        }
        if (command === "git" && args[0] === "fetch") {
          return result("");
        }
        if (command === "git" && args[0] === "merge-base") {
          return result("", args[2] === args[3] ? 0 : 1);
        }
        if (command === "gh" && args[0] === "pr" && args[1] === "list") {
          const base = args[args.indexOf("--base") + 1];
          return result(JSON.stringify(pullRequests.get(base) ?? []));
        }
        if (command === "gh" && args[0] === "pr" && args[1] === "reopen") {
          const number = Number(args[2]);
          for (const prs of pullRequests.values()) {
            const pr = prs.find((candidate) => candidate.number === number);
            if (pr) {
              pr.state = "OPEN";
            }
          }
          return result("");
        }
        if (command === "gh" && args[0] === "pr" && args[1] === "merge") {
          const number = Number(args[2]);
          const merge = mergeResults.get(number);
          const pr = pullRequests
            .get(merge.base)
            .find((candidate) => candidate.number === number);
          pr.state = "MERGED";
          pr.mergedAt = "2026-12-27T00:00:00Z";
          pr.mergeCommit = { oid: merge.mergeSha };
          branchShas.set(merge.base, merge.mergeSha);
          options.onMerge?.({ number, branchShas, pullRequests });
          return result("");
        }
        throw new Error(`Unexpected command: ${command} ${args.join(" ")}`);
      }
    }
  };
}

function mergeCalls(calls) {
  return calls.filter(
    (call) => call[0] === "gh" && call[1] === "pr" && call[2] === "merge"
  );
}

test("mergeSyncPullRequests merges sequentially and verifies landing", async () => {
  const { calls, events, options } = harness();

  const outcome = await mergeSyncPullRequests(options);

  assert.deepEqual(
    mergeCalls(calls).map((call) => call[3]),
    ["10", "11"]
  );
  assert.deepEqual(
    outcome.targets.map((target) => target.status),
    ["merged", "merged"]
  );
  assert.deepEqual(
    outcome.targets.map((target) => target.targetSha),
    [MAIN_MERGE, GH_MERGE]
  );
  assert.equal(events.at(-1).type, "sync-pr:merged");
});

test("mergeSyncPullRequests accepts an already satisfied target without a PR", async () => {
  const plan = { ...PLAN, targets: [PLAN.targets[0]] };
  const { calls, options } = harness({
    plan,
    satisfiedShas: [MAIN_TARGET],
    pullRequests: [["trunk", []]]
  });

  const outcome = await mergeSyncPullRequests(options);

  assert.equal(outcome.targets[0].status, "already-satisfied");
  assert.equal(mergeCalls(calls).length, 0);
});

test("mergeSyncPullRequests reopens a correct closed PR", async () => {
  const plan = { ...PLAN, targets: [PLAN.targets[0]] };
  const { calls, options } = harness({
    plan,
    pullRequests: [["trunk", [pullRequest({ state: "CLOSED" })]]]
  });

  const outcome = await mergeSyncPullRequests(options);

  assert.equal(outcome.targets[0].status, "merged");
  assert.equal(
    calls.filter((call) => call[0] === "gh" && call[2] === "reopen").length,
    1
  );
  assert.match(outcome.stateChanged.join(" "), /reopened/);
});

test("mergeSyncPullRequests rejects a wrong tree before merging any target", async () => {
  const { calls, options } = harness({
    satisfiedShas: [MAIN_SYNC, MAIN_MERGE, GH_MERGE]
  });

  await assert.rejects(mergeSyncPullRequests(options), (error) => {
    assert.ok(error instanceof ReleaseFailure);
    assert.equal(error.stage, "merge");
    assert.equal(error.exitCode, 6);
    assert.equal(error.code, "SYNC_PR_TREE_MISMATCH");
    assert.equal(error.evidence.role, "gh");
    return true;
  });
  assert.equal(mergeCalls(calls).length, 0);
});

test("mergeSyncPullRequests rejects conflicts and failed checks before merging", async () => {
  const conflict = harness({
    pullRequests: [
      [
        "pages-live",
        [
          pullRequest({
            number: 11,
            headRefName: "sync/gh/feature-example-1",
            headRefOid: GH_SYNC,
            baseRefName: "pages-live",
            baseRefOid: GH_TARGET,
            mergeable: "CONFLICTING",
            mergeStateStatus: "DIRTY"
          })
        ]
      ]
    ]
  });
  await assert.rejects(mergeSyncPullRequests(conflict.options), (error) => {
    assert.equal(error.code, "SYNC_PR_CONFLICT");
    return true;
  });
  assert.equal(mergeCalls(conflict.calls).length, 0);

  const failedCheck = harness({
    pullRequests: [
      [
        "pages-live",
        [
          pullRequest({
            number: 11,
            headRefName: "sync/gh/feature-example-1",
            headRefOid: GH_SYNC,
            baseRefName: "pages-live",
            baseRefOid: GH_TARGET,
            statusCheckRollup: [
              {
                __typename: "CheckRun",
                name: "typecheck",
                status: "COMPLETED",
                conclusion: "FAILURE"
              }
            ]
          })
        ]
      ]
    ]
  });
  await assert.rejects(mergeSyncPullRequests(failedCheck.options), (error) => {
    assert.equal(error.code, "SYNC_PR_CHECKS_FAILED");
    assert.deepEqual(error.evidence.failedChecks, ["typecheck (FAILURE)"]);
    return true;
  });
  assert.equal(mergeCalls(failedCheck.calls).length, 0);
});

test("mergeSyncPullRequests detects a blocked PR with no pending checks", async () => {
  const plan = { ...PLAN, targets: [PLAN.targets[0]] };
  const { options } = harness({
    plan,
    pullRequests: [
      ["trunk", [pullRequest({ mergeStateStatus: "BLOCKED" })]]
    ]
  });

  await assert.rejects(mergeSyncPullRequests(options), (error) => {
    assert.equal(error.code, "SYNC_PR_STALLED");
    assert.match(error.instructions.join("\n"), /close and reopen/);
    return true;
  });
});

test("mergeSyncPullRequests fails when no PR appears for an unsatisfied target", async () => {
  const plan = { ...PLAN, targets: [PLAN.targets[0]] };
  const { options } = harness({
    plan,
    pullRequests: [["trunk", []]]
  });

  await assert.rejects(mergeSyncPullRequests(options), (error) => {
    assert.equal(error.stage, "workflow");
    assert.equal(error.exitCode, 5);
    assert.equal(error.code, "SYNC_PR_NOT_FOUND");
    return true;
  });
});

test("mergeSyncPullRequests stops if a remaining target changes during merges", async () => {
  const { calls, options } = harness({
    onMerge: ({ number, branchShas }) => {
      if (number === 10) {
        branchShas.set("pages-live", "7".repeat(40));
      }
    }
  });

  await assert.rejects(mergeSyncPullRequests(options), (error) => {
    assert.equal(error.code, "SYNC_TARGET_CHANGED");
    assert.equal(error.evidence.role, "gh");
    assert.match(error.stateChanged.join(" "), /merged for main/);
    return true;
  });
  assert.deepEqual(
    mergeCalls(calls).map((call) => call[3]),
    ["10"]
  );
});
