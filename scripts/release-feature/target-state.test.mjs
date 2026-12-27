import assert from "node:assert/strict";
import test from "node:test";

import {
  DECLARATION_FILES,
  SETTINGS_FILE,
  settingsDeclarationText,
  withSettingsIdentity
} from "./deployment-identity.mjs";
import {
  assertTargetSatisfied,
  inspectTargetState,
  refreshRemoteBranches
} from "./target-state.mjs";

const SOURCE = "a".repeat(40);
const TARGET_SHA = "b".repeat(40);
const TARGET = Object.freeze({
  role: "gh",
  branch: "pages-live",
  host: "github.io",
  type: "static",
  basePath: "/my-fork/"
});

function settingsText(host = "render.com", type = "web-service", basePath = "/") {
  return [
    `/** @type {import('../types/settings').DeploymentSettings<'${host}'>} */`,
    "const deploymentSettings = {",
    `  host: '${host}',`,
    `  type: '${type}',`,
    "  services: [],",
    "  static: {",
    `    basePath: '${basePath}'`,
    "  }",
    "};",
    "",
    "export default deploymentSettings;",
    ""
  ].join("\n");
}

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

function fakeRun(overrides = {}) {
  const calls = [];
  const sourceSettings = settingsText();
  const targetSettings =
    overrides.targetSettings ?? withSettingsIdentity(sourceSettings, TARGET);
  async function run(command, args) {
    calls.push([command, ...args]);
    const key = [command, ...args].join(" ");
    if (key === "git ls-remote --heads origin") {
      return result(
        `${SOURCE}\trefs/heads/trunk\n${TARGET_SHA}\trefs/heads/pages-live\n`
      );
    }
    if (command === "git" && args[0] === "fetch") {
      return result("");
    }
    if (command === "git" && args[0] === "merge-base") {
      return result("", overrides.ancestor === false ? 1 : 0);
    }
    if (command === "git" && args[0] === "show") {
      const spec = args[1];
      if (spec === `${SOURCE}:${SETTINGS_FILE}`) {
        return result(sourceSettings);
      }
      if (spec === `${TARGET_SHA}:${SETTINGS_FILE}`) {
        return result(targetSettings);
      }
      for (const declarationFile of DECLARATION_FILES) {
        if (spec === `${TARGET_SHA}:${declarationFile}`) {
          return result(
            overrides.declaration ?? settingsDeclarationText(TARGET.host)
          );
        }
      }
      return result("", 128);
    }
    if (command === "git" && args[0] === "diff") {
      const workflows = args.includes(".github/workflows");
      return result(
        "",
        workflows
          ? overrides.workflowsMatch === false
            ? 1
            : 0
          : overrides.canonicalMatch === false
            ? 1
            : 0
      );
    }
    if (command === "git" && args[0] === "ls-tree") {
      return result(overrides.dist ?? "");
    }
    throw new Error(`Unexpected command: ${key}`);
  }
  return { calls, run };
}

test("refreshRemoteBranches fetches existing branches and reports missing", async () => {
  const { calls, run } = fakeRun();
  const branches = await refreshRemoteBranches({
    run,
    cwd: "/repo",
    remote: "origin",
    branches: ["trunk", "pages-live", "netlify-live"]
  });
  assert.deepEqual(branches, {
    trunk: SOURCE,
    "pages-live": TARGET_SHA,
    "netlify-live": null
  });
  assert.ok(
    calls.some(
      (call) =>
        call.join(" ") ===
        "git fetch --no-tags origin +refs/heads/trunk:refs/remotes/origin/trunk +refs/heads/pages-live:refs/remotes/origin/pages-live"
    )
  );
});

test("refreshRemoteBranches rejects unsafe branch names", async () => {
  const { calls, run } = fakeRun();
  await assert.rejects(
    refreshRemoteBranches({
      run,
      cwd: "/repo",
      remote: "origin",
      branches: ["../pages"]
    }),
    (error) => error.code === "TARGET_BRANCH_INVALID"
  );
  assert.deepEqual(calls, []);
});

test("inspectTargetState accepts a satisfied target", async () => {
  const { run } = fakeRun();
  const state = await inspectTargetState({
    run,
    cwd: "/repo",
    sourceSha: SOURCE,
    target: TARGET,
    commitSha: TARGET_SHA
  });
  assert.equal(state.satisfied, true);
  assert.equal(state.sourceAncestor, true);
  assert.equal(state.settingsMatch, true);
  assert.deepEqual(state.problems, []);
});

test("inspectTargetState allows branch-owned settings content", async () => {
  const preservedSettings = withSettingsIdentity(settingsText(), TARGET).replace(
    "services: []",
    "services: ['branch-owned-service']"
  );
  const { run } = fakeRun({ targetSettings: preservedSettings });
  const state = await inspectTargetState({
    run,
    cwd: "/repo",
    sourceSha: SOURCE,
    target: TARGET,
    commitSha: TARGET_SHA
  });
  assert.equal(state.satisfied, true);
  assert.equal(state.settingsMatch, true);
});

test("inspectTargetState reports every target problem", async () => {
  const { run } = fakeRun({
    ancestor: false,
    targetSettings: settingsText(),
    declaration: settingsDeclarationText("render.com"),
    canonicalMatch: false,
    dist: "dist/index.html\n"
  });
  const state = await inspectTargetState({
    run,
    cwd: "/repo",
    sourceSha: SOURCE,
    target: TARGET,
    commitSha: TARGET_SHA
  });
  assert.equal(state.satisfied, false);
  assert.deepEqual(
    state.problems.map((entry) => entry.code),
    [
      "SOURCE_NOT_ANCESTOR",
      "SETTINGS_IDENTITY_MISMATCH",
      "DECLARATIONS_MISMATCH",
      "CANONICAL_FILES_MISMATCH",
      "DIST_TRACKED"
    ]
  );
});

test("assertTargetSatisfied preserves state changed evidence", async () => {
  const { run } = fakeRun({ ancestor: false });
  await assert.rejects(
    assertTargetSatisfied({
      run,
      cwd: "/repo",
      sourceSha: SOURCE,
      target: TARGET,
      commitSha: TARGET_SHA,
      stateChanged: ["tag feature/example-1 pushed"]
    }),
    (error) =>
      error.code === "TARGET_NOT_SATISFIED" &&
      error.evidence.problems[0] === "SOURCE_NOT_ANCESTOR" &&
      error.stateChanged[0] === "tag feature/example-1 pushed"
  );
});
