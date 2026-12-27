import assert from "node:assert/strict";
import test from "node:test";

import {
  DECLARATION_FILES,
  SETTINGS_FILE,
  settingsDeclarationText
} from "./deployment-identity.mjs";
import {
  buildSyncMatrix,
  isCanonicalSyncPath,
  parseSyncWorkflowArgs,
  runSyncWorkflowCli
} from "./sync-workflow.mjs";

const CONFIG = {
  version: 1,
  targets: {
    render: { branch: "render-live", urls: ["https://render.example.com/"] },
    main: { branch: "trunk" },
    gh: { branch: "pages-live", urls: ["https://owner.github.io/my-fork/"] },
    netlify: { branch: "netlify-live", urls: ["https://netlify.example.com/"] }
  }
};
const SOURCE = "a".repeat(40);
const SYNC = "b".repeat(40);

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

function settingsText() {
  return [
    "/** @type {import('../types/settings').DeploymentSettings<'github.io'>} */",
    "const deploymentSettings = {",
    "  host: 'github.io',",
    "  type: 'static',",
    "  services: ['branch-owned-service'],",
    "  static: {",
    "    basePath: '/my-fork/'",
    "  }",
    "};",
    "",
    "export default deploymentSettings;",
    ""
  ].join("\n");
}

function fakeRun({ canonicalMatch = true } = {}) {
  return async function run(command, args) {
    if (command === "git" && args[0] === "merge-base") {
      return result("");
    }
    if (command === "git" && args[0] === "show") {
      if (args[1] === `${SYNC}:${SETTINGS_FILE}`) {
        return result(settingsText());
      }
      for (const declarationFile of DECLARATION_FILES) {
        if (args[1] === `${SYNC}:${declarationFile}`) {
          return result(settingsDeclarationText("github.io"));
        }
      }
      return result("", 128);
    }
    if (command === "git" && args[0] === "diff") {
      return result("", canonicalMatch ? 0 : 1);
    }
    if (command === "git" && args[0] === "ls-tree") {
      return result("");
    }
    throw new Error(`Unexpected command: ${command} ${args.join(" ")}`);
  };
}

test("buildSyncMatrix uses config branches in policy role order", () => {
  assert.deepEqual(
    buildSyncMatrix(CONFIG, "feature/release-orchestration-1"),
    [
      {
        role: "main",
        target_branch: "trunk",
        deployment_name: "Main",
        preserve_settings: false,
        sync_branch: "sync/main/feature-release-orchestration-1"
      },
      {
        role: "gh",
        target_branch: "pages-live",
        deployment_name: "GitHub Pages",
        preserve_settings: true,
        sync_branch: "sync/gh/feature-release-orchestration-1"
      },
      {
        role: "netlify",
        target_branch: "netlify-live",
        deployment_name: "Netlify",
        preserve_settings: true,
        sync_branch: "sync/netlify/feature-release-orchestration-1"
      },
      {
        role: "render",
        target_branch: "render-live",
        deployment_name: "Render",
        preserve_settings: true,
        sync_branch: "sync/render/feature-release-orchestration-1"
      }
    ]
  );
});

test("isCanonicalSyncPath covers workflows and canonical files only", () => {
  assert.equal(isCanonicalSyncPath(".github/workflows/typecheck.yml"), true);
  assert.equal(isCanonicalSyncPath(".github/deployment-targets.json"), true);
  assert.equal(isCanonicalSyncPath("Dockerfile"), true);
  assert.equal(
    isCanonicalSyncPath("src/deployment/settings/settings.mjs.d.ts"),
    true
  );
  assert.equal(isCanonicalSyncPath("src/deployment/settings/settings.mjs"), false);
  assert.equal(isCanonicalSyncPath("src/main.ts"), false);
});

test("parseSyncWorkflowArgs rejects unknown duplicate and missing options", () => {
  assert.throws(
    () => parseSyncWorkflowArgs(["matrix", "--config", "x", "--wat", "y"]),
    /Unknown option/
  );
  assert.throws(
    () =>
      parseSyncWorkflowArgs([
        "matrix",
        "--config",
        "x",
        "--config",
        "y",
        "--tag",
        "feature/a-1"
      ]),
    /Duplicate option/
  );
  assert.throws(
    () => parseSyncWorkflowArgs(["matrix", "--config", "x"]),
    /--tag is required/
  );
});

test("sync workflow CLI emits matrix JSON", async () => {
  let stdout = "";
  const code = await runSyncWorkflowCli(
    ["matrix", "--config", "targets.json", "--tag", "feature/example-2"],
    {
      readFile: () => JSON.stringify(CONFIG),
      write: (text) => {
        stdout += text;
      },
      writeError: () => {}
    }
  );
  assert.equal(code, 0);
  assert.equal(JSON.parse(stdout).include[1].sync_branch, "sync/gh/feature-example-2");
});

test("sync workflow CLI validates an existing sync branch", async () => {
  let stdout = "";
  const code = await runSyncWorkflowCli(
    [
      "validate-existing",
      "--config",
      "targets.json",
      "--role",
      "gh",
      "--source-sha",
      SOURCE,
      "--sync-sha",
      SYNC,
      "--repository",
      "owner/my-fork"
    ],
    {
      readFile: () => JSON.stringify(CONFIG),
      run: fakeRun(),
      write: (text) => {
        stdout += text;
      },
      writeError: () => {}
    }
  );
  assert.equal(code, 0);
  assert.equal(JSON.parse(stdout).satisfied, true);
});

test("sync workflow CLI rejects a mismatched existing sync branch", async () => {
  let stderr = "";
  const code = await runSyncWorkflowCli(
    [
      "validate-existing",
      "--config",
      "targets.json",
      "--role",
      "gh",
      "--source-sha",
      SOURCE,
      "--sync-sha",
      SYNC,
      "--repository",
      "owner/my-fork"
    ],
    {
      readFile: () => JSON.stringify(CONFIG),
      run: fakeRun({ canonicalMatch: false }),
      write: () => {},
      writeError: (text) => {
        stderr += text;
      }
    }
  );
  assert.equal(code, 1);
  assert.match(stderr, /CANONICAL_FILES_MISMATCH/);
  assert.match(stderr, /will not force-push/);
});
