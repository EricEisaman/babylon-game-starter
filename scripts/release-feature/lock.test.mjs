import assert from "node:assert/strict";
import test from "node:test";

import {
  acquireReleaseLock,
  deleteReleaseLock,
  formatLockMessage,
  lockMatchesPlan,
  parseLockMessage,
  readReleaseLock,
  releaseReleaseLock
} from "./lock.mjs";
import { ReleaseFailure } from "./output.mjs";

const HEAD = "a".repeat(40);
const TREE = "1".repeat(40);
const LOCK_SHA = "f".repeat(40);
const OTHER_LOCK = "e".repeat(40);
const STARTED = "2026-12-27T12:00:00.000Z";

const PLAN = {
  tag: "feature/release-orchestration-3",
  repository: { slug: "someone/my-fork" },
  source: { branch: "feature/release-orchestration", sha: HEAD },
  targets: [
    { role: "main", branch: "trunk" },
    { role: "gh", branch: "pages-live" }
  ]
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

function harness(overrides = {}) {
  const calls = [];
  const lockResponses = [...(overrides.lockResponses ?? [""])];
  let commitMessage = null;
  let commitEnv = null;

  async function run(command, args, runOptions = {}) {
    calls.push([command, ...args]);
    const key = [command, ...args].join(" ");
    if (key === "git ls-remote origin refs/release-locks/orchestration") {
      const sha = lockResponses.shift() ?? "";
      return result(
        sha === "" ? "" : `${sha}\trefs/release-locks/orchestration\n`
      );
    }
    if (key === `git rev-parse ${HEAD}^{tree}`) {
      return result(`${TREE}\n`);
    }
    if (command === "git" && args[0] === "commit-tree") {
      commitMessage = args.at(-1);
      commitEnv = runOptions.env;
      return result(`${LOCK_SHA}\n`);
    }
    if (key === `git push origin ${LOCK_SHA}:refs/release-locks/orchestration`) {
      if (overrides.pushLockError) {
        throw new Error("push rejected");
      }
      return result("");
    }
    if (
      key ===
      "git fetch --no-tags origin +refs/release-locks/orchestration:refs/release-feature/lock-inspect"
    ) {
      return result("");
    }
    if (key === "git show -s --format=%B refs/release-feature/lock-inspect") {
      return result(overrides.showMessage ?? formatLockMessage({
        plan: PLAN,
        operator: { login: "someone" },
        startedAt: STARTED
      }));
    }
    if (
      args[0] === "push" &&
      args.at(-1) === ":refs/release-locks/orchestration"
    ) {
      if (overrides.deleteLockError) {
        throw new Error("delete rejected");
      }
      return result("");
    }
    throw new Error(`Unexpected command: ${key}`);
  }

  return {
    calls,
    run,
    get commitMessage() {
      return commitMessage;
    },
    get commitEnv() {
      return commitEnv;
    }
  };
}

function acquireOptions(fake, overrides = {}) {
  return {
    run: fake.run,
    cwd: "/repo",
    remote: "origin",
    plan: PLAN,
    operator: { login: "someone" },
    gitIdentity: {
      name: "Eric Example",
      email: "eric@example.com",
      signingEnabled: false
    },
    now: () => new Date(STARTED),
    env: { PATH: "/bin" },
    ...overrides
  };
}

test("lock message round-trips metadata", () => {
  const message = formatLockMessage({
    plan: PLAN,
    operator: { login: "someone" },
    startedAt: STARTED
  });
  assert.deepEqual(parseLockMessage(message), {
    tag: PLAN.tag,
    repository: "someone/my-fork",
    sourceBranch: "feature/release-orchestration",
    sourceCommit: HEAD,
    operator: "someone",
    startedAt: STARTED,
    targets: [
      { role: "main", branch: "trunk" },
      { role: "gh", branch: "pages-live" }
    ]
  });
  assert.throws(
    () => parseLockMessage("not a lock\n"),
    (error) => error instanceof ReleaseFailure && error.code === "LOCK_METADATA_INVALID"
  );
});

test("acquireReleaseLock creates and pushes a metadata commit", async () => {
  const fake = harness();
  const lock = await acquireReleaseLock(acquireOptions(fake));

  assert.equal(lock.sha, LOCK_SHA);
  assert.equal(lock.held, true);
  assert.equal(lock.metadata.tag, PLAN.tag);
  assert.match(fake.commitMessage, /Release lock: feature\/release-orchestration-3/);
  assert.equal(fake.commitEnv.PATH, "/bin");
  assert.equal(fake.commitEnv.GIT_AUTHOR_NAME, "Eric Example");
  assert.equal(fake.commitEnv.GIT_COMMITTER_DATE, STARTED);
  assert.deepEqual(
    fake.calls.map((call) => call.slice(0, 2).join(" ")),
    [
      "git ls-remote",
      "git rev-parse",
      "git commit-tree",
      "git push"
    ]
  );
});

test("acquireReleaseLock signs lock commit when configured", async () => {
  const fake = harness();
  await acquireReleaseLock(
    acquireOptions(fake, {
      gitIdentity: {
        name: "Eric Example",
        email: "eric@example.com",
        signingEnabled: true
      }
    })
  );
  const commitCall = fake.calls.find((call) => call[1] === "commit-tree");
  assert.equal(commitCall[2], "-S");
});

test("acquireReleaseLock rejects held lock and push race", async () => {
  const held = harness({
    lockResponses: [OTHER_LOCK],
    showMessage: formatLockMessage({
      plan: { ...PLAN, tag: "feature/other-1" },
      operator: { login: "other" },
      startedAt: STARTED
    })
  });
  await assert.rejects(
    acquireReleaseLock(acquireOptions(held)),
    (error) => error.stage === "lock" && error.code === "LOCK_HELD"
  );
  assert.equal(held.calls.some((call) => call[1] === "commit-tree"), false);

  const race = harness({
    lockResponses: ["", OTHER_LOCK],
    pushLockError: true,
    showMessage: formatLockMessage({
      plan: { ...PLAN, tag: "feature/other-1" },
      operator: { login: "other" },
      startedAt: STARTED
    })
  });
  await assert.rejects(
    acquireReleaseLock(acquireOptions(race)),
    (error) => error.code === "LOCK_HELD_RACE"
  );
});

test("acquireReleaseLock reclaims the same release lock", async () => {
  const fake = harness({ lockResponses: [OTHER_LOCK] });
  const lock = await acquireReleaseLock(acquireOptions(fake));

  assert.equal(lock.sha, OTHER_LOCK);
  assert.equal(lock.held, true);
  assert.equal(lock.recovered, true);
  assert.equal(lock.reclaimed, true);
  assert.equal(lock.metadata.tag, PLAN.tag);
  assert.equal(fake.calls.some((call) => call[1] === "commit-tree"), false);
  assert.equal(fake.calls.some((call) => call[1] === "push"), false);
  assert.equal(lockMatchesPlan(lock.metadata, PLAN, "someone"), true);
  assert.equal(lockMatchesPlan(lock.metadata, PLAN, "other"), false);
  assert.equal(
    lockMatchesPlan(lock.metadata, { ...PLAN, tag: "feature/other-1" }, "someone"),
    false
  );
});

test("readReleaseLock inspects metadata and tolerates malformed metadata", async () => {
  const fake = harness({ lockResponses: [LOCK_SHA] });
  const lock = await readReleaseLock({
    run: fake.run,
    cwd: "/repo",
    remote: "origin"
  });
  assert.equal(lock.held, true);
  assert.equal(lock.metadata.operator, "someone");
  assert.equal(lock.metadataError, null);

  const malformed = harness({
    lockResponses: [LOCK_SHA],
    showMessage: "manual lock\n"
  });
  const inspected = await readReleaseLock({
    run: malformed.run,
    cwd: "/repo",
    remote: "origin"
  });
  assert.equal(inspected.metadata, null);
  assert.match(inspected.metadataError, /metadata/);
});

test("deleteReleaseLock uses lease and rejects changed lock", async () => {
  const fake = harness({ lockResponses: [LOCK_SHA] });
  const deleted = await deleteReleaseLock({
    run: fake.run,
    cwd: "/repo",
    remote: "origin",
    expectedSha: LOCK_SHA,
    stage: "unlock"
  });
  assert.equal(deleted.deleted, true);
  assert.ok(
    fake.calls.some(
      (call) =>
        call[1] === "push" &&
        call[2] ===
          `--force-with-lease=refs/release-locks/orchestration:${LOCK_SHA}` &&
        call.at(-1) === ":refs/release-locks/orchestration"
    )
  );

  const changed = harness({ lockResponses: [OTHER_LOCK] });
  await assert.rejects(
    deleteReleaseLock({
      run: changed.run,
      cwd: "/repo",
      remote: "origin",
      expectedSha: LOCK_SHA,
      stage: "unlock"
    }),
    (error) =>
      error.stage === "unlock" &&
      error.code === "LOCK_CHANGED_SINCE_INSPECTION"
  );
  assert.equal(changed.calls.some((call) => call[1] === "push"), false);
});

test("releaseReleaseLock deletes only the acquired lock", async () => {
  const fake = harness({ lockResponses: [LOCK_SHA] });
  const released = await releaseReleaseLock({
    run: fake.run,
    cwd: "/repo",
    remote: "origin",
    lock: { sha: LOCK_SHA }
  });
  assert.equal(released.deleted, true);

  const absent = harness({ lockResponses: [""] });
  const result = await deleteReleaseLock({
    run: absent.run,
    cwd: "/repo",
    remote: "origin",
    expectedSha: LOCK_SHA
  });
  assert.equal(result.alreadyAbsent, true);
});
