import assert from "node:assert/strict";
import test from "node:test";

import { settingsDeclarationText } from "./deployment-identity.mjs";
import { ReleaseFailure } from "./output.mjs";
import { collectPreflight, parseRemoteLockRef } from "./preflight.mjs";

const HEAD = "a".repeat(40);
const OTHER = "b".repeat(40);
const MAIN_SHA = "c".repeat(40);
const GH_SHA = "d".repeat(40);
const TAG_OBJECT = "e".repeat(40);
const LOCK_SHA = "f".repeat(40);

const CONFIG = {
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
      urls: ["https://my-fork.netlify.app/"]
    }
  }
};

function settingsText(host = "render.com", type = "web-service") {
  return [
    `/** @type {import('../types/settings').DeploymentSettings<'${host}'>} */`,
    "const deploymentSettings = {",
    `  host: '${host}',`,
    `  type: '${type}',`,
    "  services: [],",
    "  static: {",
    "    basePath: '/'",
    "  }",
    "};",
    "",
    "export default deploymentSettings;",
    ""
  ].join("\n");
}

function harness(overrides = {}) {
  const calls = [];
  const files = new Map([
    [".github/deployment-targets.json", JSON.stringify(CONFIG)],
    ["src/deployment/settings/settings.mjs", settingsText()],
    [
      "src/deployment/settings/settings.mjs.d.ts",
      settingsDeclarationText("render.com")
    ],
    [
      "src/deployment/settings/settings.d.mts",
      settingsDeclarationText("render.com")
    ],
    [
      "dist/version.json",
      JSON.stringify({ version: 1, commit: HEAD })
    ]
  ]);
  if (overrides.files) {
    for (const [name, value] of Object.entries(overrides.files)) {
      if (value === null) {
        files.delete(name);
      } else {
        files.set(name, value);
      }
    }
  }
  const statusResponses = [...(overrides.statusResponses ?? ["", ""])];
  const responses = new Map(Object.entries(overrides.responses ?? {}));

  async function run(command, args, runOptions = {}) {
    calls.push([command, ...args]);
    const key = [command, ...args].join(" ");
    if (key === "git status --porcelain=v1 -z --untracked-files=all") {
      return result(statusResponses.shift() ?? "");
    }
    if (responses.has(key)) {
      const value = responses.get(key);
      return typeof value === "function" ? value(args, runOptions) : value;
    }
    switch (key) {
      case "git rev-parse --show-toplevel":
        return result("/repo\n");
      case "git symbolic-ref --quiet --short HEAD":
        return result("feature/release-orchestration\n");
      case "git rev-parse --verify HEAD^{commit}":
        return result(`${HEAD}\n`);
      case "git remote get-url origin":
        return result("git@github.com:someone/my-fork.git\n");
      case "git fetch --prune --no-tags origin +refs/heads/*:refs/remotes/origin/*":
        return result("");
      case "git ls-remote --heads origin":
        return result(
          `${MAIN_SHA}\trefs/heads/trunk\n` +
            `${GH_SHA}\trefs/heads/pages-live\n` +
            `${OTHER}\trefs/heads/feature/release-orchestration\n`
        );
      case "git ls-remote --tags origin":
        return result(
          `${TAG_OBJECT}\trefs/tags/feature/release-orchestration-2\n` +
            `${OTHER}\trefs/tags/feature/release-orchestration-2^{}\n`
        );
      case "git ls-remote origin refs/release-locks/orchestration":
        return result("");
      case "git config --get user.name":
        return result("Eric Example\n");
      case "git config --get user.email":
        return result("eric@example.com\n");
      case "git config --get commit.gpgsign":
      case "git config --get user.signingkey":
      case "git config --get gpg.format":
        return result("", 1);
      case "gh auth status --hostname github.com":
        return result("");
      case "gh api user --jq .login":
        return result("someone\n");
      case "gh api repos/someone/my-fork --jq .permissions.push":
        return result("true\n");
      case "gh api repos/someone/my-fork/pages":
        return result(
          JSON.stringify({
            build_type: "workflow",
            html_url: "https://someone.github.io/my-fork/",
            cname: null,
            source: { branch: "pages-live", path: "/" }
          })
        );
      case "npm run predeploy":
      case "npm run test:release":
      case "npm run build":
        return result("");
      default:
        if (command === "git" && args[0] === "merge-base") {
          return result("", args[2] === OTHER ? 0 : 1);
        }
        throw new Error(`Unexpected command: ${key}`);
    }
  }

  function result(stdout, code = 0) {
    return Object.freeze({
      command: "fake",
      args: [],
      code,
      signal: null,
      stdout,
      stderr: "",
      timedOut: false,
      durationMs: 0
    });
  }

  async function readFile(file) {
    const normalized = String(file).replaceAll("\\", "/");
    for (const [name, value] of files) {
      if (normalized.endsWith(`/${name}`)) {
        return value;
      }
    }
    const error = new Error(`missing ${normalized}`);
    error.code = "ENOENT";
    throw error;
  }

  async function statFile() {
    return { isFile: () => true };
  }

  return {
    calls,
    options: {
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
      run,
      readFile,
      statFile,
      cwd: "/repo/subdir",
      interactive: false,
      nodeVersion: overrides.nodeVersion ?? "v24.0.0"
    }
  };
}

test("collectPreflight builds the locked plan and runs full checks", async () => {
  const { calls, options } = harness();
  const preflight = await collectPreflight(options);

  assert.equal(preflight.root, "/repo");
  assert.equal(preflight.plan.tag, "feature/release-orchestration-3");
  assert.equal(preflight.plan.source.action, "push");
  assert.equal(preflight.lock.held, false);
  assert.equal(preflight.operator.login, "someone");
  assert.equal(preflight.gitIdentity.name, "Eric Example");
  assert.equal(preflight.pages.buildType, "workflow");
  assert.deepEqual(preflight.manualProviders, [
    {
      role: "netlify",
      provider: "netlify",
      branch: "netlify-live",
      urls: ["https://my-fork.netlify.app/"]
    }
  ]);
  assert.equal(preflight.gates.ran, true);
  assert.equal(preflight.gates.marker.commit, HEAD);
  assert.ok(calls.some((call) => call[1] === "fetch"));
  assert.ok(calls.some((call) => call.join(" ") === "npm run predeploy"));
  assert.ok(calls.some((call) => call.join(" ") === "npm run test:release"));
  assert.ok(calls.some((call) => call.join(" ") === "npm run build"));
});

test("collectPreflight rejects dirty tree before fetch or predeploy", async () => {
  const { calls, options } = harness({
    statusResponses: ["?? notes.txt\0"]
  });
  await assert.rejects(
    collectPreflight(options),
    (error) =>
      error instanceof ReleaseFailure &&
      error.code === "WORKTREE_DIRTY" &&
      error.evidence.entries[0].path === "notes.txt"
  );
  assert.equal(calls.some((call) => call[1] === "fetch"), false);
  assert.equal(calls.some((call) => call[0] === "npm"), false);
});

test("collectPreflight reports missing config with setup instruction", async () => {
  const { options } = harness({
    files: { ".github/deployment-targets.json": null }
  });
  await assert.rejects(
    collectPreflight(options),
    (error) =>
      error.code === "CONFIG_MISSING" &&
      error.instructions.some((line) => line.includes("setup:maintainer"))
  );
});

function lockMessage(operator) {
  return [
    "Release lock: feature/release-orchestration-3",
    "",
    "Repository: someone/my-fork",
    "Source-Branch: feature/release-orchestration",
    `Source-Commit: ${HEAD}`,
    `Operator: ${operator}`,
    "Started-At: 2026-12-27T12:00:00.000Z",
    "Targets: main=trunk,gh=pages-live,netlify=netlify-live",
    ""
  ].join("\n");
}

function heldLockResponses(operator) {
  return {
    "git ls-remote origin refs/release-locks/orchestration": {
      code: 0,
      signal: null,
      stdout: `${LOCK_SHA}\trefs/release-locks/orchestration\n`,
      stderr: ""
    },
    "git fetch --no-tags origin +refs/release-locks/orchestration:refs/release-feature/lock-inspect":
      {
        code: 0,
        signal: null,
        stdout: "",
        stderr: ""
      },
    "git show -s --format=%B refs/release-feature/lock-inspect": {
      code: 0,
      signal: null,
      stdout: lockMessage(operator),
      stderr: ""
    }
  };
}

test("collectPreflight rejects held lock before predeploy", async () => {
  const { calls, options } = harness({
    responses: heldLockResponses("other")
  });
  await assert.rejects(
    collectPreflight(options),
    (error) => error.stage === "lock" && error.code === "LOCK_HELD"
  );
  assert.equal(calls.some((call) => call[0] === "npm"), false);
  assert.deepEqual(
    parseRemoteLockRef(`${LOCK_SHA}\trefs/release-locks/orchestration\n`),
    { ref: "refs/release-locks/orchestration", sha: LOCK_SHA, held: true }
  );
});

test("collectPreflight allows same-release lock reclaim", async () => {
  const { options } = harness({
    responses: heldLockResponses("someone")
  });
  const preflight = await collectPreflight(options);

  assert.equal(preflight.lock.held, true);
  assert.equal(preflight.lock.reclaim, true);
  assert.equal(preflight.lock.metadata.tag, preflight.plan.tag);
  assert.equal(preflight.lock.metadata.operator, "someone");
});

test("collectPreflight rejects Pages legacy source with exact fix", async () => {
  const { options } = harness({
    responses: {
      "gh api repos/someone/my-fork/pages": {
        code: 0,
        signal: null,
        stdout: JSON.stringify({
          build_type: "legacy",
          html_url: "https://someone.github.io/my-fork/",
          source: { branch: "pages-live", path: "/" }
        }),
        stderr: ""
      }
    }
  });
  await assert.rejects(
    collectPreflight(options),
    (error) =>
      error.code === "PAGES_SOURCE_NOT_ACTIONS" &&
      error.instructions.some((line) =>
        line.includes("Source to GitHub Actions")
      )
  );
});

test("collectPreflight rejects source settings identity mismatch", async () => {
  const { options } = harness({
    files: {
      "src/deployment/settings/settings.mjs": settingsText("netlify", "static")
    }
  });
  await assert.rejects(
    collectPreflight(options),
    (error) => error.code === "SOURCE_SETTINGS_IDENTITY_MISMATCH"
  );
});

test("collectPreflight rejects local gates dirtying the tree", async () => {
  const { options } = harness({
    statusResponses: ["", " M package.json\0"]
  });
  await assert.rejects(
    collectPreflight(options),
    (error) => error.code === "LOCAL_GATES_DIRTIED_WORKTREE"
  );
});

test("collectPreflight rejects unsupported Node before commands", async () => {
  const { calls, options } = harness({ nodeVersion: "v18.0.0" });
  await assert.rejects(
    collectPreflight(options),
    (error) => error.code === "NODE_UNSUPPORTED"
  );
  assert.deepEqual(calls, []);
});


test("collectPreflight rejects release test failure before build", async () => {
  const { calls, options } = harness({
    responses: {
      "npm run test:release": () => {
        throw new Error("release tests failed");
      }
    }
  });
  await assert.rejects(
    collectPreflight(options),
    (error) => error.code === "RELEASE_TESTS_FAILED"
  );
  assert.ok(!calls.some((call) => call.join(" ") === "npm run build"));
});

test("collectPreflight rejects version marker mismatch", async () => {
  const { options } = harness({
    files: {
      "dist/version.json": JSON.stringify({ version: 1, commit: OTHER })
    }
  });
  await assert.rejects(
    collectPreflight(options),
    (error) =>
      error.code === "VERSION_MARKER_MISMATCH" &&
      error.evidence.expectedCommit === HEAD &&
      error.evidence.actualCommit === OTHER
  );
});
