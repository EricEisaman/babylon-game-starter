import assert from "node:assert/strict";
import test from "node:test";

import {
  ArgsError,
  assertDeploymentBranchesMatchConfig,
  parseDeploymentBranches,
  parseReleaseArgs
} from "./args.mjs";
import { validateDeploymentConfig } from "./config.mjs";

function assertArgsIssue(callback, pattern) {
  assert.throws(
    callback,
    (error) =>
      error instanceof ArgsError &&
      error.issues.some((issue) => pattern.test(issue))
  );
}

test("parseDeploymentBranches returns canonical role order", () => {
  assert.deepEqual(
    parseDeploymentBranches("render=render-live, main=trunk, gh=pages-live"),
    { main: "trunk", gh: "pages-live", render: "render-live" }
  );
});

test("parseDeploymentBranches rejects malformed exact sets", () => {
  assertArgsIssue(
    () => parseDeploymentBranches("gh=pages-live"),
    /must include main/
  );
  assertArgsIssue(
    () => parseDeploymentBranches("main=main,main=trunk"),
    /repeats role: main/
  );
  assertArgsIssue(
    () => parseDeploymentBranches("main=main,preview=preview"),
    /unknown role: preview/
  );
  assertArgsIssue(
    () => parseDeploymentBranches("main=sync/gh/release-1"),
    /generated sync branch/
  );
  assertArgsIssue(() => parseDeploymentBranches("main"), /role=branch/);
});

test("deployment branches flag must equal full config", () => {
  const config = validateDeploymentConfig({
    version: 1,
    targets: {
      main: { branch: "trunk" },
      gh: {
        branch: "pages-live",
        urls: ["https://example.github.io/project/"]
      }
    }
  });
  assert.equal(
    assertDeploymentBranchesMatchConfig(
      { main: "trunk", gh: "pages-live" },
      config
    ),
    true
  );
  assertArgsIssue(
    () => assertDeploymentBranchesMatchConfig({ main: "trunk" }, config),
    /missing role: gh/
  );
  assertArgsIssue(
    () =>
      assertDeploymentBranchesMatchConfig(
        { main: "trunk", gh: "pages-live", render: "render-live" },
        config
      ),
    /unconfigured role: render/
  );
  assertArgsIssue(
    () =>
      assertDeploymentBranchesMatchConfig(
        { main: "main", gh: "pages-live" },
        config
      ),
    /main must equal config branch trunk/
  );
});

test("parseReleaseArgs supports release defaults and overrides", () => {
  assert.deepEqual(
    parseReleaseArgs([
      "--deployment-branches=main=trunk,gh=pages-live",
      "--remote",
      "upstream",
      "--tag=feature/release-orchestration-1",
      "--dry-run",
      "--yes",
      "--json"
    ]),
    {
      mode: "release",
      deploymentBranches: { main: "trunk", gh: "pages-live" },
      remote: "upstream",
      tag: "feature/release-orchestration-1",
      dryRun: true,
      yes: true,
      json: true,
      help: false
    }
  );
  assert.equal(
    parseReleaseArgs(["--deployment-branches", "main=main"]).remote,
    "origin"
  );
});

test("parseReleaseArgs supports unlock and help modes", () => {
  assert.equal(
    parseReleaseArgs([
      "--unlock",
      "--deployment-branches",
      "main=main",
      "--yes"
    ]).mode,
    "unlock"
  );
  assert.equal(parseReleaseArgs(["--help"]).help, true);
  assert.equal(parseReleaseArgs(["-h"]).help, true);
});

test("parseReleaseArgs rejects unsafe or ambiguous input", () => {
  assertArgsIssue(() => parseReleaseArgs([]), /deployment-branches is required/);
  assertArgsIssue(
    () => parseReleaseArgs(["--deployment-branches", "main=main", "extra"]),
    /Unexpected positional/
  );
  assertArgsIssue(
    () => parseReleaseArgs(["--deployment-branches", "main=main", "--wat"]),
    /Unknown argument/
  );
  assertArgsIssue(
    () =>
      parseReleaseArgs([
        "--deployment-branches",
        "main=main",
        "--dry-run",
        "--dry-run"
      ]),
    /must not be repeated/
  );
  assertArgsIssue(
    () => parseReleaseArgs(["--deployment-branches", "main=main", "--yes=true"]),
    /does not accept a value/
  );
  assertArgsIssue(
    () => parseReleaseArgs(["--deployment-branches", "main=main", "--remote"]),
    /--remote requires a value/
  );
  assertArgsIssue(
    () =>
      parseReleaseArgs([
        "--deployment-branches",
        "main=main",
        "--remote=-origin"
      ]),
    /safe existing git remote/
  );
  assertArgsIssue(
    () =>
      parseReleaseArgs([
        "--deployment-branches",
        "main=main",
        "--unlock",
        "--tag=feature/foo-1"
      ]),
    /--tag cannot be combined/
  );
});
