import assert from "node:assert/strict";
import test from "node:test";

import { formatPlan, ReleaseFailure } from "./output.mjs";
import {
  assertConfirmationAllowed,
  buildReleasePlan,
  confirmationDecision
} from "./plan.mjs";

const HEAD = "a".repeat(40);
const OTHER = "b".repeat(40);
const MAIN_SHA = "c".repeat(40);
const GH_SHA = "d".repeat(40);

function baseOptions() {
  return {
    args: {
      mode: "release",
      deploymentBranches: {
        main: "trunk",
        gh: "pages-live",
        netlify: "netlify-live"
      },
      remote: "origin",
      tag: null,
      dryRun: true,
      yes: false,
      json: false,
      help: false
    },
    config: {
      version: 1,
      targets: {
        main: { branch: "trunk" },
        gh: {
          branch: "pages-live",
          urls: ["https://someone.github.io/my-fork/"],
          deployWorkflow: "deploy-pages.yml"
        },
        netlify: {
          branch: "netlify-live",
          urls: [
            "https://my-fork.netlify.app/",
            "https://example.com/"
          ]
        }
      }
    },
    repository: {
      host: "github.com",
      owner: "someone",
      repo: "my-fork",
      slug: "someone/my-fork",
      httpsUrl: "https://github.com/someone/my-fork",
      isUserSite: false,
      pagesBasePath: "/my-fork/"
    },
    source: { branch: "feature/release-orchestration", sha: HEAD },
    remoteBranches: {
      trunk: MAIN_SHA,
      "pages-live": GH_SHA,
      "feature/release-orchestration": OTHER
    },
    remoteTags: {
      "feature/release-orchestration-2": { sha: OTHER, peeledSha: OTHER }
    },
    sourceAncestry: { remoteIsAncestor: true, headIsAncestor: false },
    interactive: false
  };
}

test("buildReleasePlan locks targets, tag, bootstrap, and smoke URLs", () => {
  const plan = buildReleasePlan(baseOptions());

  assert.equal(plan.schemaVersion, 1);
  assert.equal(plan.mode, "release");
  assert.equal(plan.dryRun, true);
  assert.equal(plan.repository.slug, "someone/my-fork");
  assert.equal(plan.remote, "origin");
  assert.deepEqual(plan.source, {
    branch: "feature/release-orchestration",
    sha: HEAD,
    remoteSha: OTHER,
    action: "push",
    reason: "fast-forward"
  });
  assert.equal(plan.tag, "feature/release-orchestration-3");
  assert.equal(plan.tagReused, false);
  assert.equal(plan.tagNumber, 3);
  assert.equal(plan.lockRef, "refs/release-locks/orchestration");
  assert.equal(plan.configPath, ".github/deployment-targets.json");
  assert.deepEqual(
    plan.targets.map((target) => target.role),
    ["main", "gh", "netlify"]
  );
  assert.deepEqual(plan.targets[0], {
    role: "main",
    branch: "trunk",
    provider: null,
    host: "render.com",
    type: "web-service",
    basePath: "/",
    preserveSettings: false,
    urls: [],
    deployWorkflow: null,
    syncBranch: "sync/main/feature-release-orchestration-3",
    remoteSha: MAIN_SHA,
    missing: false,
    bootstrap: false
  });
  assert.equal(plan.targets[1].provider, "github-pages");
  assert.equal(plan.targets[1].host, "github.io");
  assert.equal(plan.targets[1].basePath, "/my-fork/");
  assert.equal(plan.targets[1].deployWorkflow, "deploy-pages.yml");
  assert.equal(plan.targets[1].syncBranch, "sync/gh/feature-release-orchestration-3");
  assert.equal(plan.targets[2].missing, true);
  assert.equal(plan.targets[2].bootstrap, true);
  assert.equal(plan.targets[2].remoteSha, null);
  assert.deepEqual(plan.smokeUrls, [
    "https://someone.github.io/my-fork/",
    "https://my-fork.netlify.app/",
    "https://example.com/"
  ]);
  assert.deepEqual(plan.confirmation, {
    required: false,
    allowed: true,
    reason: "dry-run"
  });
  assert.equal(Object.isFrozen(plan), true);
  assert.equal(Object.isFrozen(plan.targets), true);
  assert.equal(Object.isFrozen(plan.targets[1].urls), true);

  const text = formatPlan(plan);
  assert.match(text, /DRY RUN RELEASE PLAN/);
  assert.match(text, /Repository: someone\/my-fork/);
  assert.match(text, /- gh: pages-live/);
  assert.match(text, /Deploy workflow: deploy-pages\.yml/);
});

test("confirmationDecision gates non-interactive real releases", () => {
  assert.deepEqual(
    confirmationDecision({ dryRun: true, yes: false, interactive: false }),
    { required: false, allowed: true, reason: "dry-run" }
  );
  assert.deepEqual(
    confirmationDecision({ dryRun: false, yes: true, interactive: false }),
    { required: false, allowed: true, reason: "yes-flag" }
  );
  assert.deepEqual(
    confirmationDecision({ dryRun: false, yes: false, interactive: true }),
    { required: true, allowed: true, reason: "interactive" }
  );
  assert.deepEqual(
    confirmationDecision({ dryRun: false, yes: false, interactive: false }),
    { required: true, allowed: false, reason: "non-interactive" }
  );

  const options = baseOptions();
  options.args.dryRun = false;
  const plan = buildReleasePlan(options);
  assert.equal(plan.confirmation.allowed, false);
  assert.throws(
    () => assertConfirmationAllowed(plan),
    (error) =>
      error instanceof ReleaseFailure &&
      error.stage === "preflight" &&
      error.code === "CONFIRMATION_REQUIRED" &&
      /non-interactive/.test(error.message)
  );
});

test("buildReleasePlan supports explicit reused tag and user site", () => {
  const options = baseOptions();
  options.args.tag = "release-2026-12-27";
  options.remoteTags = {
    "release-2026-12-27": { sha: OTHER, peeledSha: HEAD }
  };
  options.repository = {
    host: "github.com",
    owner: "someone",
    repo: "someone.github.io",
    slug: "someone/someone.github.io",
    httpsUrl: "https://github.com/someone/someone.github.io",
    isUserSite: true,
    pagesBasePath: "/"
  };
  options.config.targets.gh.urls = ["https://someone.github.io/"];

  const plan = buildReleasePlan(options);
  assert.equal(plan.tag, "release-2026-12-27");
  assert.equal(plan.tagReused, true);
  assert.equal(plan.tagNumber, null);
  assert.equal(plan.targets[1].basePath, "/");
  assert.equal(plan.targets[1].syncBranch, "sync/gh/release-2026-12-27");
});

test("buildReleasePlan rejects mode, branch mismatch, and detached source", () => {
  const unlock = baseOptions();
  unlock.args.mode = "unlock";
  assert.throws(() => buildReleasePlan(unlock), /release mode/);

  const mismatch = baseOptions();
  mismatch.args.deploymentBranches.gh = "other-pages";
  assert.throws(
    () => buildReleasePlan(mismatch),
    /--deployment-branches gh must equal config branch pages-live/
  );

  const detached = baseOptions();
  detached.source.branch = null;
  assert.throws(
    () => buildReleasePlan(detached),
    (error) => error.code === "SOURCE_BRANCH_DETACHED"
  );

  const targetSource = baseOptions();
  targetSource.source.branch = "trunk";
  assert.throws(() => buildReleasePlan(targetSource), /main target branch/);
});

test("buildReleasePlan rejects missing main and unsafe source sync", () => {
  const missingMain = baseOptions();
  delete missingMain.remoteBranches.trunk;
  assert.throws(
    () => buildReleasePlan(missingMain),
    (error) =>
      error instanceof ReleaseFailure &&
      error.code === "MAIN_TARGET_MISSING" &&
      /does not exist/.test(error.message)
  );

  const behind = baseOptions();
  behind.sourceAncestry = { remoteIsAncestor: false, headIsAncestor: true };
  assert.throws(
    () => buildReleasePlan(behind),
    (error) =>
      error.stage === "source" &&
      error.code === "SOURCE_BEHIND" &&
      /behind/.test(error.message)
  );

  const diverged = baseOptions();
  diverged.sourceAncestry = {
    remoteIsAncestor: false,
    headIsAncestor: false
  };
  assert.throws(
    () => buildReleasePlan(diverged),
    (error) => error.code === "SOURCE_DIVERGED"
  );
});

test("buildReleasePlan rejects invalid SHAs and repository identity", () => {
  const badSource = baseOptions();
  badSource.source.sha = "abc";
  assert.throws(() => buildReleasePlan(badSource), /full commit SHA/);

  const badRemote = baseOptions();
  badRemote.remoteBranches.trunk = "not-a-sha";
  assert.throws(() => buildReleasePlan(badRemote), /full commit SHA/);

  const badRepository = baseOptions();
  badRepository.repository.pagesBasePath = "/wrong/";
  assert.throws(() => buildReleasePlan(badRepository), /Pages basePath/);
});
