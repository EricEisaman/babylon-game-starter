import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import test from "node:test";

import {
  DECLARATION_FILES,
  SETTINGS_FILE,
  settingsDeclarationText,
  withSettingsIdentity
} from "./deployment-identity.mjs";
import {
  acquireReleaseLock,
  readReleaseLock,
  releaseReleaseLock
} from "./lock.mjs";
import { createCommandRunner } from "./runner.mjs";
import {
  inspectTargetState,
  refreshRemoteBranches
} from "./target-state.mjs";

const PAGES_HOST = ["git", "hub.io"].join("");
const TARGET = Object.freeze({
  role: "gh",
  branch: "pages-live",
  host: PAGES_HOST,
  type: "static",
  basePath: "/my-fork/"
});

function settingsText() {
  return [
    "/** @type {import('../types/settings').DeploymentSettings<'render.com'>} */",
    "const deploymentSettings = {",
    "  host: 'render.com',",
    "  type: 'web-service',",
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

function writeRepoFile(work, relativePath, text) {
  const path = join(work, relativePath);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

function makeGitFixture(t) {
  const root = mkdtempSync(join(tmpdir(), "release-integration-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bare = join(root, "remote.git");
  const work = join(root, "work");
  const env = {
    ...process.env,
    HOME: root,
    USERPROFILE: root,
    XDG_CONFIG_HOME: join(root, ".config"),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
    GIT_AUTHOR_NAME: "Release Test",
    GIT_AUTHOR_EMAIL: "release-test@example.com",
    GIT_COMMITTER_NAME: "Release Test",
    GIT_COMMITTER_EMAIL: "release-test@example.com",
    GIT_AUTHOR_DATE: "2026-12-27T12:00:00Z",
    GIT_COMMITTER_DATE: "2026-12-27T12:00:00Z"
  };

  function git(cwd, args) {
    const result = spawnSync("git", args, {
      cwd,
      env,
      encoding: "utf8",
      shell: false,
      timeout: 30_000
    });
    assert.equal(
      result.status,
      0,
      `git ${args.join(" ")} failed:\n${result.stdout}\n${result.stderr}`
    );
    return result.stdout.trim();
  }

  git(root, ["init", "--bare", bare]);
  git(root, ["init", work]);
  git(work, ["symbolic-ref", "HEAD", "refs/heads/feature/example"]);
  git(work, ["config", "user.name", "Release Test"]);
  git(work, ["config", "user.email", "release-test@example.com"]);
  git(work, ["config", "commit.gpgsign", "false"]);
  git(work, ["config", "tag.gpgsign", "false"]);
  git(work, ["config", "core.autocrlf", "false"]);

  const sourceSettings = settingsText();
  writeRepoFile(work, "README.md", "# Release fixture\n");
  writeRepoFile(work, SETTINGS_FILE, sourceSettings);
  for (const declarationFile of DECLARATION_FILES) {
    writeRepoFile(work, declarationFile, settingsDeclarationText("render.com"));
  }
  git(work, ["add", "."]);
  git(work, ["commit", "-m", "source"]);
  const sourceSha = git(work, ["rev-parse", "HEAD"]);
  git(work, ["remote", "add", "origin", bare]);
  git(work, ["push", "origin", "HEAD:refs/heads/feature/example"]);

  git(work, ["checkout", "-b", TARGET.branch]);
  writeRepoFile(work, SETTINGS_FILE, withSettingsIdentity(sourceSettings, TARGET));
  for (const declarationFile of DECLARATION_FILES) {
    writeRepoFile(work, declarationFile, settingsDeclarationText(TARGET.host));
  }
  git(work, ["add", "."]);
  git(work, ["commit", "-m", "target identity"]);
  const targetSha = git(work, ["rev-parse", "HEAD"]);
  git(work, ["push", "origin", TARGET.branch]);
  git(work, ["checkout", "feature/example"]);

  return {
    root,
    bare,
    work,
    env,
    git,
    sourceSha,
    targetSha,
    run: createCommandRunner({ cwd: work, env })
  };
}

test("integration: release lock lifecycle against a real bare remote", async (t) => {
  const fixture = makeGitFixture(t);
  const plan = {
    tag: "feature/example-1",
    repository: { slug: "someone/my-fork" },
    source: { branch: "feature/example", sha: fixture.sourceSha },
    targets: [
      { role: "main", branch: "trunk" },
      { role: "gh", branch: TARGET.branch }
    ]
  };
  const options = {
    run: fixture.run,
    cwd: fixture.work,
    remote: "origin",
    plan,
    operator: { login: "someone" },
    gitIdentity: {
      name: "Release Test",
      email: "release-test@example.com",
      signingEnabled: false
    },
    now: () => new Date("2026-12-27T12:00:00.000Z"),
    env: fixture.env
  };

  const lock = await acquireReleaseLock(options);
  assert.match(lock.sha, /^[0-9a-f]{40}$/);
  assert.equal(lock.held, true);
  assert.equal(lock.metadata.tag, plan.tag);

  const inspected = await readReleaseLock({
    run: fixture.run,
    cwd: fixture.work,
    remote: "origin"
  });
  assert.equal(inspected.held, true);
  assert.equal(inspected.sha, lock.sha);
  assert.equal(inspected.metadata.operator, "someone");
  assert.equal(inspected.metadata.sourceCommit, fixture.sourceSha);

  const reclaimed = await acquireReleaseLock(options);
  assert.equal(reclaimed.sha, lock.sha);
  assert.equal(reclaimed.held, true);
  assert.equal(reclaimed.recovered, true);
  assert.equal(reclaimed.reclaimed, true);

  await assert.rejects(
    acquireReleaseLock({
      ...options,
      plan: { ...plan, tag: "feature/example-2" }
    }),
    (error) => {
      assert.equal(error.code, "LOCK_HELD");
      return true;
    }
  );

  const released = await releaseReleaseLock({
    run: fixture.run,
    cwd: fixture.work,
    remote: "origin",
    lock: reclaimed
  });
  assert.equal(released.deleted, true);

  const absent = await readReleaseLock({
    run: fixture.run,
    cwd: fixture.work,
    remote: "origin"
  });
  assert.equal(absent.held, false);
  assert.equal(absent.sha, null);
});

test("integration: target state against real branches and commits", async (t) => {
  const fixture = makeGitFixture(t);

  const branches = await refreshRemoteBranches({
    run: fixture.run,
    cwd: fixture.work,
    remote: "origin",
    branches: ["feature/example", TARGET.branch, "missing-live"]
  });
  assert.deepEqual(branches, {
    "feature/example": fixture.sourceSha,
    [TARGET.branch]: fixture.targetSha,
    "missing-live": null
  });

  const satisfied = await inspectTargetState({
    run: fixture.run,
    cwd: fixture.work,
    sourceSha: fixture.sourceSha,
    target: TARGET,
    commitSha: fixture.targetSha
  });
  assert.equal(satisfied.satisfied, true);
  assert.equal(satisfied.sourceAncestor, true);
  assert.equal(satisfied.settingsMatch, true);
  assert.equal(satisfied.declarationsMatch, true);
  assert.deepEqual(satisfied.problems, []);

  const reversed = await inspectTargetState({
    run: fixture.run,
    cwd: fixture.work,
    sourceSha: fixture.targetSha,
    target: TARGET,
    commitSha: fixture.sourceSha
  });
  assert.equal(reversed.satisfied, false);
  assert.ok(
    reversed.problems.some((problem) => problem.code === "SOURCE_NOT_ANCESTOR")
  );
  assert.ok(
    reversed.problems.some(
      (problem) => problem.code === "SETTINGS_IDENTITY_MISMATCH"
    )
  );
});

test(
  "integration: fake gh executable through the real command runner",
  {
    skip:
      process.platform === "win32"
        ? "fake gh executable fixture requires a POSIX shebang"
        : false
  },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), "release-fake-gh-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const bin = join(root, "bin");
    const logPath = join(root, "gh-calls.jsonl");
    mkdirSync(bin);
    const ghPath = join(bin, "gh");
    writeFileSync(
      ghPath,
      [
        "#!/usr/bin/env node",
        'const fs = require("node:fs");',
        "fs.appendFileSync(process.env.FAKE_GH_LOG, JSON.stringify(process.argv.slice(2)) + '\\n');",
        'if (process.argv[2] === "fail") {',
        '  console.error("token=super-secret failed");',
        "  process.exit(3);",
        "}",
        'console.log("someone");',
        ""
      ].join("\n")
    );
    chmodSync(ghPath, 0o755);

    const env = {
      ...process.env,
      PATH: `${bin}${delimiter}${process.env.PATH ?? ""}`,
      FAKE_GH_LOG: logPath
    };
    const run = createCommandRunner({
      cwd: root,
      env,
      secrets: ["super-secret"]
    });

    const result = await run("gh", ["api", "user", "--jq", ".login"]);
    assert.equal(result.stdout, "someone\n");
    assert.deepEqual(
      readFileSync(logPath, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line)),
      [["api", "user", "--jq", ".login"]]
    );

    await assert.rejects(run("gh", ["fail"]), (error) => {
      assert.match(error.message, /exit 3/);
      assert.doesNotMatch(error.message, /super-secret/);
      assert.match(error.message, /token=/);
      return true;
    });
  }
);
