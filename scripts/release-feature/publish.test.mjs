import assert from "node:assert/strict";
import test from "node:test";

import { ReleaseFailure } from "./output.mjs";
import { publishReleaseSource } from "./publish.mjs";

const HEAD = "a".repeat(40);
const MAIN_SHA = "b".repeat(40);
const NETLIFY_SHA = "c".repeat(40);
const BOOT_SHA = "d".repeat(40);
const OTHER_SHA = "e".repeat(40);
const TAG_SHA = "f".repeat(40);
const TREE_SHA = "1".repeat(40);
const TAG = "feature/release-orchestration-3";
const STARTED = "2026-12-27T12:00:00.000Z";

const SETTINGS_SOURCE = [
  "/** @type {import('../types/settings').DeploymentSettings<'render.com'>} */",
  "export default {",
  "  host: 'render.com',",
  "  type: 'web-service',",
  "  basePath: '/',",
  "  services: {}",
  "};",
  ""
].join("\n");

function result(stdout = "") {
  return Object.freeze({
    command: "git",
    args: [],
    code: 0,
    signal: null,
    stdout,
    stderr: "",
    timedOut: false,
    durationMs: 0
  });
}

function makePlan(overrides = {}) {
  const plan = {
    remote: "origin",
    repository: { slug: "someone/my-fork" },
    source: {
      branch: "feature/release-orchestration",
      sha: HEAD,
      remoteSha: null,
      action: "push",
      reason: "absent"
    },
    tag: TAG,
    tagReused: false,
    targets: [
      {
        role: "main",
        branch: "trunk",
        provider: null,
        host: "render.com",
        type: "web-service",
        basePath: "/",
        preserveSettings: false,
        urls: [],
        deployWorkflow: null,
        syncBranch: `sync/main/${TAG.replaceAll("/", "-")}`,
        remoteSha: MAIN_SHA,
        missing: false,
        bootstrap: false
      },
      {
        role: "gh",
        branch: "pages-live",
        provider: "github-pages",
        host: "github.io",
        type: "static",
        basePath: "/my-fork/",
        preserveSettings: true,
        urls: ["https://example.invalid/my-fork/"],
        deployWorkflow: "deploy-pages.yml",
        syncBranch: `sync/gh/${TAG.replaceAll("/", "-")}`,
        remoteSha: null,
        missing: true,
        bootstrap: true
      },
      {
        role: "netlify",
        branch: "site-live",
        provider: "netlify",
        host: "netlify",
        type: "static",
        basePath: "/",
        preserveSettings: true,
        urls: ["https://example.invalid/"],
        deployWorkflow: null,
        syncBranch: `sync/netlify/${TAG.replaceAll("/", "-")}`,
        remoteSha: NETLIFY_SHA,
        missing: false,
        bootstrap: false
      }
    ]
  };
  return { ...plan, ...overrides };
}

function harness(overrides = {}) {
  const calls = [];
  const inputs = [];
  const envs = [];
  const removedTempDirs = [];
  const remoteBranches = {
    trunk: MAIN_SHA,
    "site-live": NETLIFY_SHA,
    ...(overrides.remoteBranches ?? {})
  };
  const remoteTags = { ...(overrides.remoteTags ?? {}) };
  const pushFailures = new Set(overrides.pushFailures ?? []);
  let blobCounter = 0;
  let commitMessage = null;
  let tagInput = null;
  let localTagExists = overrides.localTagExists === true;

  async function run(command, args, runOptions = {}) {
    calls.push([command, ...args]);
    inputs.push(runOptions.input ?? null);
    envs.push(runOptions.env ?? null);
    const key = [command, ...args].join(" ");

    if (command === "git" && args[0] === "ls-remote" && args[2]?.startsWith("refs/heads/")) {
      const branch = args[2].slice("refs/heads/".length);
      const sha = remoteBranches[branch];
      return result(sha ? `${sha}\trefs/heads/${branch}\n` : "");
    }
    if (command === "git" && args[0] === "ls-remote" && args[2]?.startsWith("refs/tags/")) {
      const tag = args[2].slice("refs/tags/".length);
      const entry = remoteTags[tag];
      return result(
        entry
          ? `${entry.sha}\trefs/tags/${tag}\n${entry.peeledSha}\trefs/tags/${tag}^{}\n`
          : ""
      );
    }
    if (command === "git" && args[0] === "push") {
      const refspec = args[2];
      const [sha, ref] = refspec.split(":");
      if (pushFailures.has(ref)) {
        throw new Error("push rejected");
      }
      if (ref.startsWith("refs/heads/")) {
        remoteBranches[ref.slice("refs/heads/".length)] = sha;
      } else if (ref.startsWith("refs/tags/")) {
        remoteTags[ref.slice("refs/tags/".length)] = {
          sha,
          peeledSha: HEAD
        };
      }
      return result("");
    }
    if (
      key ===
      "git fetch --no-tags origin +refs/heads/trunk:refs/release-feature/bootstrap-main"
    ) {
      return result("");
    }
    if (key === `git show ${MAIN_SHA}:src/deployment/settings/settings.mjs`) {
      return result(SETTINGS_SOURCE);
    }
    if (key === `git read-tree ${MAIN_SHA}`) {
      return result("");
    }
    if (key === "git hash-object -w --stdin") {
      blobCounter += 1;
      return result(`${String(blobCounter).repeat(40)}\n`);
    }
    if (command === "git" && args[0] === "update-index") {
      return result("");
    }
    if (key === "git write-tree") {
      return result(`${TREE_SHA}\n`);
    }
    if (command === "git" && args[0] === "commit-tree") {
      commitMessage = args.at(-1);
      return result(`${BOOT_SHA}\n`);
    }
    if (key === "git mktag") {
      tagInput = runOptions.input;
      return result(`${TAG_SHA}\n`);
    }
    if (
      key ===
      `git rev-parse --verify --quiet refs/tags/${TAG}^{commit}`
    ) {
      if (!localTagExists) {
        throw new Error("missing local tag");
      }
      return result(`${OTHER_SHA}\n`);
    }
    if (command === "git" && args[0] === "tag" && args[1] === "-s") {
      localTagExists = true;
      return result("");
    }
    if (key === `git rev-parse refs/tags/${TAG}`) {
      return result(`${TAG_SHA}\n`);
    }
    if (key === `git tag -d ${TAG}`) {
      localTagExists = false;
      return result("");
    }
    throw new Error(`Unexpected command: ${key}`);
  }

  return {
    calls,
    inputs,
    envs,
    removedTempDirs,
    remoteBranches,
    remoteTags,
    run,
    get commitMessage() {
      return commitMessage;
    },
    get tagInput() {
      return tagInput;
    },
    async makeTempDir() {
      return "/tmp/release-publish-test";
    },
    async removeTempDir(path) {
      removedTempDirs.push(path);
    }
  };
}

function publishOptions(fake, overrides = {}) {
  return {
    run: fake.run,
    cwd: "/repo",
    plan: makePlan(),
    operator: { login: "someone" },
    gitIdentity: {
      name: "Eric Example",
      email: "eric@example.com",
      signingEnabled: false
    },
    now: () => new Date(STARTED),
    env: { PATH: "/bin" },
    makeTempDir: fake.makeTempDir,
    removeTempDir: fake.removeTempDir,
    ...overrides
  };
}

test("publishReleaseSource pushes source, bootstraps identity, then tags", async () => {
  const fake = harness();
  const published = await publishReleaseSource(publishOptions(fake));

  assert.equal(published.source.pushed, true);
  assert.deepEqual(published.bootstrapped, [
    {
      role: "gh",
      branch: "pages-live",
      sha: BOOT_SHA,
      parentSha: MAIN_SHA
    }
  ]);
  assert.equal(
    published.targets.find((target) => target.role === "gh").remoteSha,
    BOOT_SHA
  );
  assert.equal(published.tag.sha, TAG_SHA);
  assert.deepEqual(published.stateChanged, [
    "source branch feature/release-orchestration pushed",
    "deployment branch pages-live bootstrapped",
    `tag ${TAG} pushed`
  ]);

  const pushRefs = fake.calls
    .filter((call) => call[1] === "push")
    .map((call) => call[3].split(":")[1]);
  assert.deepEqual(pushRefs, [
    "refs/heads/feature/release-orchestration",
    "refs/heads/pages-live",
    `refs/tags/${TAG}`
  ]);

  const settingsInput = fake.inputs.find(
    (input) => typeof input === "string" && input.includes("DeploymentSettings")
  );
  assert.match(settingsInput, /DeploymentSettings<'github\.io'>/);
  assert.match(settingsInput, /host: 'github\.io'/);
  assert.match(settingsInput, /type: 'static'/);
  assert.match(settingsInput, /basePath: '\/my-fork\/'/);
  assert.equal(
    fake.inputs.filter(
      (input) =>
        typeof input === "string" &&
        input.includes("DeploymentSettings<'github.io'>") &&
        input.includes("declare const")
    ).length,
    2
  );
  assert.match(fake.commitMessage, /Bootstrap gh deployment branch/);
  assert.match(fake.tagInput, new RegExp(`object ${HEAD}`));
  assert.match(fake.tagInput, /tagger Eric Example <eric@example\.com>/);
  assert.deepEqual(fake.removedTempDirs, ["/tmp/release-publish-test"]);
});

test("publishReleaseSource reuses equal source and existing tag", async () => {
  const plan = makePlan({
    source: {
      branch: "feature/release-orchestration",
      sha: HEAD,
      remoteSha: HEAD,
      action: "none",
      reason: "equal"
    },
    tagReused: true,
    targets: makePlan().targets.filter((target) => target.role !== "gh")
  });
  const fake = harness({
    remoteBranches: { "feature/release-orchestration": HEAD },
    remoteTags: { [TAG]: { sha: TAG_SHA, peeledSha: HEAD } }
  });
  const published = await publishReleaseSource(
    publishOptions(fake, { plan })
  );

  assert.equal(published.source.pushed, false);
  assert.equal(published.tag.reused, true);
  assert.deepEqual(published.stateChanged, []);
  assert.equal(fake.calls.some((call) => call[1] === "push"), false);
});

test("publishReleaseSource stops when source push fails", async () => {
  const fake = harness({
    pushFailures: ["refs/heads/feature/release-orchestration"]
  });
  await assert.rejects(
    publishReleaseSource(publishOptions(fake)),
    (error) =>
      error instanceof ReleaseFailure &&
      error.stage === "source" &&
      error.code === "SOURCE_PUSH_FAILED" &&
      error.stateChanged.length === 0
  );
  assert.equal(fake.calls.some((call) => call[1] === "commit-tree"), false);
  assert.equal(fake.calls.some((call) => call[1] === "mktag"), false);
});

test("publishReleaseSource rejects bootstrap race without overwriting", async () => {
  const plan = makePlan({
    source: {
      branch: "feature/release-orchestration",
      sha: HEAD,
      remoteSha: HEAD,
      action: "none",
      reason: "equal"
    }
  });
  const fake = harness({
    remoteBranches: {
      "feature/release-orchestration": HEAD,
      "pages-live": OTHER_SHA
    }
  });
  await assert.rejects(
    publishReleaseSource(publishOptions(fake, { plan })),
    (error) => error.code === "BOOTSTRAP_RACE"
  );
  assert.equal(fake.calls.some((call) => call[1] === "commit-tree"), false);
  assert.equal(
    fake.calls.some(
      (call) => call[1] === "push" && call[3].endsWith(":refs/heads/pages-live")
    ),
    false
  );
});

test("publishReleaseSource rejects tag at another commit", async () => {
  const plan = makePlan({
    source: {
      branch: "feature/release-orchestration",
      sha: HEAD,
      remoteSha: HEAD,
      action: "none",
      reason: "equal"
    },
    targets: makePlan().targets.filter((target) => target.role !== "gh")
  });
  const fake = harness({
    remoteBranches: { "feature/release-orchestration": HEAD },
    remoteTags: { [TAG]: { sha: TAG_SHA, peeledSha: OTHER_SHA } }
  });
  await assert.rejects(
    publishReleaseSource(publishOptions(fake, { plan })),
    (error) => error.code === "TAG_EXISTS_ELSEWHERE"
  );
});

test("publishReleaseSource signs bootstrap commit and tag when configured", async () => {
  const plan = makePlan({
    source: {
      branch: "feature/release-orchestration",
      sha: HEAD,
      remoteSha: HEAD,
      action: "none",
      reason: "equal"
    }
  });
  const fake = harness({
    remoteBranches: { "feature/release-orchestration": HEAD }
  });
  const published = await publishReleaseSource(
    publishOptions(fake, {
      plan,
      gitIdentity: {
        name: "Eric Example",
        email: "eric@example.com",
        signingEnabled: true
      }
    })
  );

  assert.equal(published.tag.sha, TAG_SHA);
  const commitCall = fake.calls.find((call) => call[1] === "commit-tree");
  assert.equal(commitCall[2], "-S");
  assert.ok(
    fake.calls.some(
      (call) => call[1] === "tag" && call[2] === "-s" && call.includes(TAG)
    )
  );
  assert.ok(
    fake.calls.some((call) => call[1] === "tag" && call[2] === "-d")
  );
});
