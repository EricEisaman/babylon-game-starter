import assert from "node:assert/strict";
import test from "node:test";

import {
  buildResumeCommand,
  buildUnlockCommand,
  formatReleaseHelp,
  runOrchestration,
  runReleaseOrchestration,
  runUnlockOrchestration
} from "./orchestrator.mjs";
import { ReleaseFailure } from "./output.mjs";

const SOURCE_SHA = "a".repeat(40);
const LOCK_SHA = "b".repeat(40);
const TAG = "feature-example-1";

function makeArgs(mode = "release", overrides = {}) {
  return {
    mode,
    help: false,
    deploymentBranches: { main: "main", gh: "gh-pages" },
    remote: "origin",
    tag: null,
    dryRun: false,
    yes: false,
    json: false,
    ...overrides
  };
}

function makePlan(overrides = {}) {
  return {
    schemaVersion: 1,
    mode: "release",
    dryRun: false,
    yes: false,
    json: false,
    repository: { owner: "example", repo: "repo", slug: "example/repo" },
    remote: "origin",
    source: { branch: "feature/example", sha: SOURCE_SHA },
    tag: TAG,
    lockRef: "refs/heads/sigma-release-lock",
    confirmation: { required: true, allowed: true, reason: "interactive" },
    targets: [
      {
        role: "main",
        branch: "main",
        provider: null,
        urls: [],
        deployWorkflow: null
      },
      {
        role: "gh",
        branch: "gh-pages",
        provider: "github-pages",
        urls: ["https://example.com/"],
        deployWorkflow: null
      }
    ],
    smokeUrls: ["https://example.com/version.json"],
    ...overrides
  };
}

function makeLog() {
  return {
    path: "/repo/.git/release-feature/logs/test.log",
    events: [],
    flushed: false,
    write(event) {
      this.events.push(event);
    },
    async flush() {
      this.flushed = true;
    }
  };
}

function stageFakes(plan, { failSync = false } = {}) {
  const order = [];
  const calls = {};
  const published = plan.targets.map((target) => ({
    ...target,
    mergedSha: SOURCE_SHA
  }));
  const synced = published.map((target) => ({ ...target }));

  return {
    order,
    calls,
    published,
    synced,
    collectPreflight: async (input) => {
      order.push("preflight");
      calls.preflight = input;
      return {
        root: "/repo",
        plan,
        operator: "Example User",
        gitIdentity: { name: "Example User", email: "user@example.com" },
        lock: { held: false, reclaim: false }
      };
    },
    acquireReleaseLock: async (input) => {
      order.push("acquire");
      calls.acquire = input;
      return { ref: plan.lockRef, sha: LOCK_SHA, reclaimed: false };
    },
    publishReleaseSource: async (input) => {
      order.push("publish");
      calls.publish = input;
      return {
        targets: published,
        tag: { sha: SOURCE_SHA },
        bootstrapped: [],
        stateChanged: ["source branch pushed", `tag ${TAG} pushed`]
      };
    },
    runSyncStage: async (input) => {
      order.push("sync");
      calls.sync = input;
      if (failSync) {
        throw new ReleaseFailure({
          stage: "workflow",
          code: "SYNC_FAILED",
          message: "Sync failed.",
          instructions: ["Rerun the same command."],
          stateChanged: ["sync workflow dispatched"]
        });
      }
      return {
        targets: synced,
        stateChanged: [...input.stateChanged, "sync pull requests merged"]
      };
    },
    runDeployStage: async (input) => {
      order.push("deploy");
      calls.deploy = input;
      return {
        deployments: [],
        smokeUrls: plan.smokeUrls,
        stateChanged: [...input.stateChanged, "deployment smoke passed"]
      };
    },
    releaseReleaseLock: async (input) => {
      order.push("release-lock");
      calls.releaseLock = input;
      return { deleted: true, alreadyAbsent: false };
    }
  };
}

function releaseOptions(plan, argOverrides = {}, overrides = {}, fakeOptions = {}) {
  const fakes = stageFakes(plan, fakeOptions);
  const emitted = [];
  const log = makeLog();
  return {
    fakes,
    emitted,
    log,
    options: {
      args: makeArgs("release", argOverrides),
      cwd: "/repo",
      env: {},
      run: async () => ({ stdout: "", stderr: "", exitCode: 0 }),
      emit: (event) => emitted.push(event),
      log,
      ...fakes,
      ...overrides
    }
  };
}

test("help and resume commands are explicit and config driven", () => {
  const help = formatReleaseHelp();
  assert.match(help, /--deployment-branches/);
  assert.match(help, /--unlock/);
  assert.match(help, /\.github\/deployment-targets\.json/);

  assert.equal(
    buildResumeCommand(
      makeArgs("release", { remote: "upstream", yes: true, json: true }),
      makePlan()
    ),
    "npm run release:feature -- " +
      "--deployment-branches main=main,gh=gh-pages " +
      `--remote upstream --tag ${TAG} --yes --json`
  );
  assert.equal(
    buildUnlockCommand(makeArgs("unlock", { yes: true })),
    "npm run release:feature -- " +
      "--deployment-branches main=main,gh=gh-pages --unlock --yes"
  );
});

test("dry run prints the plan and changes no remote state", async () => {
  const plan = makePlan({
    dryRun: true,
    confirmation: { required: false, allowed: true, reason: "dry-run" }
  });
  const plans = [];
  const successes = [];
  const { fakes, emitted, log, options } = releaseOptions(
    plan,
    { dryRun: true },
    {
      writePlan: (text) => plans.push(text),
      writeSuccess: (text) => successes.push(text)
    }
  );

  const result = await runReleaseOrchestration(options);

  assert.equal(result.dryRun, true);
  assert.deepEqual(result.stateChanged, []);
  assert.deepEqual(fakes.order, ["preflight"]);
  assert.match(plans[0], /DRY RUN RELEASE PLAN/);
  assert.match(successes[0], /DRY RUN COMPLETE/);
  assert.deepEqual(emitted.map((event) => event.type), ["release:start"]);
  assert.ok(log.events.some((event) => event.type === "release:plan-text"));
  assert.ok(log.events.some((event) => event.type === "release:dry-run-complete"));
  assert.equal(log.flushed, true);
});

test("real release confirms, then runs every stage in order", async () => {
  const plan = makePlan();
  const prompts = [];
  const successes = [];
  const { fakes, log, options } = releaseOptions(plan, {}, {
    interactive: true,
    prompt: async (message) => {
      prompts.push(message);
      return TAG;
    },
    writePlan: () => {},
    writeSuccess: (text) => successes.push(text)
  });

  const result = await runOrchestration(options);

  assert.deepEqual(fakes.order, [
    "preflight",
    "acquire",
    "publish",
    "sync",
    "deploy",
    "release-lock"
  ]);
  assert.deepEqual(prompts, [`Type ${TAG} to confirm this locked release plan: `]);
  assert.equal(fakes.calls.sync.targets, fakes.published);
  assert.equal(fakes.calls.deploy.targets, fakes.synced);
  assert.match(fakes.calls.sync.resumeCommand, new RegExp(`--tag ${TAG}`));
  assert.ok(result.stateChanged.includes(`release lock acquired at ${plan.lockRef}`));
  assert.ok(result.stateChanged.includes("sync pull requests merged"));
  assert.ok(result.stateChanged.includes("deployment smoke passed"));
  assert.ok(result.stateChanged.includes(`release lock deleted at ${plan.lockRef}`));
  assert.match(successes[0], /RELEASE COMPLETE/);
  assert.equal(log.flushed, true);
});

test("non-interactive confirmation blocks before lock acquisition", async () => {
  const plan = makePlan({
    confirmation: { required: true, allowed: false, reason: "non-interactive" }
  });
  const { fakes, log, options } = releaseOptions(plan, {}, {
    interactive: false,
    writePlan: () => {}
  });

  await assert.rejects(
    runReleaseOrchestration(options),
    (error) =>
      error instanceof ReleaseFailure &&
      error.code === "CONFIRMATION_REQUIRED" &&
      error.stage === "preflight"
  );
  assert.deepEqual(fakes.order, ["preflight"]);
  assert.ok(log.events.some((event) => event.type === "release:failed"));
});

test("sync failure keeps the lock and reports all changed state", async () => {
  const plan = makePlan({
    yes: true,
    confirmation: { required: false, allowed: true, reason: "yes-flag" }
  });
  const { fakes, options } = releaseOptions(
    plan,
    { yes: true },
    { writePlan: () => {} },
    { failSync: true }
  );

  await assert.rejects(runReleaseOrchestration(options), (error) => {
    assert.equal(error.code, "SYNC_FAILED");
    assert.ok(error.stateChanged.includes(`release lock acquired at ${plan.lockRef}`));
    assert.ok(error.stateChanged.includes("source branch pushed"));
    assert.ok(error.stateChanged.includes("sync workflow dispatched"));
    return true;
  });
  assert.deepEqual(fakes.order, ["preflight", "acquire", "publish", "sync"]);
});

test("JSON mode emits plan and success events without human writers", async () => {
  const plan = makePlan({
    yes: true,
    json: true,
    confirmation: { required: false, allowed: true, reason: "yes-flag" }
  });
  let humanWrites = 0;
  const { emitted, options } = releaseOptions(
    plan,
    { yes: true, json: true },
    {
      writePlan: () => {
        humanWrites += 1;
      },
      writeSuccess: () => {
        humanWrites += 1;
      }
    }
  );

  await runReleaseOrchestration(options);

  assert.equal(humanWrites, 0);
  assert.ok(emitted.some((event) => event.type === "release:plan"));
  assert.ok(emitted.some((event) => event.type === "release:success"));
});

function heldLock() {
  return {
    ref: "refs/heads/sigma-release-lock",
    held: true,
    sha: LOCK_SHA,
    metadata: {
      tag: TAG,
      sourceBranch: "feature/example",
      sourceCommit: SOURCE_SHA,
      operator: "Example User",
      startedAt: "2026-12-27T12:00:00.000Z",
      targets: [
        { role: "main", branch: "main" },
        { role: "gh", branch: "gh-pages" }
      ]
    },
    metadataError: null
  };
}

function unlockSetup(lock, argOverrides = {}, overrides = {}) {
  const emitted = [];
  const log = makeLog();
  const deletes = [];
  const config = {
    version: 1,
    targets: {
      main: { branch: "main" },
      gh: { branch: "gh-pages", urls: ["https://example.com/"] }
    }
  };

  return {
    emitted,
    log,
    deletes,
    options: {
      args: makeArgs("unlock", argOverrides),
      cwd: "/repo",
      env: {},
      emit: (event) => emitted.push(event),
      log,
      run: async (command, commandArgs) => {
        assert.equal(command, "git");
        if (commandArgs[0] === "rev-parse") {
          return { stdout: "/repo\n", stderr: "", exitCode: 0 };
        }
        if (commandArgs[0] === "remote") {
          return {
            stdout: "https://github.com/example/repo.git\n",
            stderr: "",
            exitCode: 0
          };
        }
        throw new Error(`Unexpected git args: ${commandArgs.join(" ")}`);
      },
      readFile: async () => `${JSON.stringify(config)}\n`,
      readReleaseLock: async () => lock,
      deleteReleaseLock: async (input) => {
        deletes.push(input);
        return { deleted: true, alreadyAbsent: false };
      },
      ...overrides
    }
  };
}

test("unlock dry run inspects without deleting", async () => {
  const texts = [];
  const { options, deletes } = unlockSetup(heldLock(), { dryRun: true }, {
    writeText: (text) => texts.push(text)
  });

  const result = await runUnlockOrchestration(options);

  assert.equal(result.deleted, false);
  assert.deepEqual(deletes, []);
  assert.match(texts[0], /DRY RUN UNLOCK PLAN/);
  assert.match(texts[0], new RegExp(TAG));
});

test("unlock requires confirmation and deletes only the inspected lock", async () => {
  const blocked = unlockSetup(heldLock(), {}, {
    interactive: false,
    writeText: () => {}
  });
  await assert.rejects(
    runUnlockOrchestration(blocked.options),
    (error) => error.code === "CONFIRMATION_REQUIRED" && error.stage === "unlock"
  );
  assert.deepEqual(blocked.deletes, []);

  const prompts = [];
  const allowed = unlockSetup(heldLock(), {}, {
    interactive: true,
    prompt: async (message) => {
      prompts.push(message);
      return "UNLOCK";
    },
    writeText: () => {}
  });
  const result = await runUnlockOrchestration(allowed.options);

  assert.deepEqual(prompts, ["Type UNLOCK to delete this release lock: "]);
  assert.equal(result.deleted, true);
  assert.equal(allowed.deletes[0].expectedSha, LOCK_SHA);
  assert.equal(allowed.deletes[0].stage, "unlock");
});

test("unlock with no held lock is a successful no-op", async () => {
  const lock = {
    ref: "refs/heads/sigma-release-lock",
    held: false,
    sha: null,
    metadata: null,
    metadataError: null
  };
  const { options, deletes } = unlockSetup(lock, {}, {
    interactive: false,
    writeText: () => {}
  });

  const result = await runUnlockOrchestration(options);

  assert.equal(result.deleted, false);
  assert.equal(result.alreadyAbsent, true);
  assert.deepEqual(deletes, []);
});
