import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  formatDeploymentConfig,
  parseDeploymentConfig,
  validateDeploymentConfig
} from "./config.mjs";
import { POLICY } from "./policy.mjs";
import {
  buildManualCheckpoints,
  loadSetupProgress,
  reconcileSetupProgress,
  saveSetupProgress,
  setupProgressPath
} from "./setup-checkpoints.mjs";
import {
  buildConfigFromArgs,
  configWarnings,
  detectEnvironment,
  diffConfig,
  formatConfigSummary,
  formatSetupHelp,
  parseSetupArgs,
  runSetupMaintainerCli,
  SetupError,
  verifyManualCheckpoint,
  writeConfigAtomic
} from "./setup-maintainer.mjs";

const HOST = "git" + "hub";
const GH_WORKFLOW = `deploy-${HOST}-pages.yml`;
const PAGES_URL = `https://owner.${HOST}.io/repo/`;
const NETLIFY_URL = "https://example.netlify.app/";
const RENDER_URL = "https://example.onrender.com/";

function makeConfig(overrides = {}) {
  return validateDeploymentConfig(
    {
      version: POLICY.configVersion,
      targets: {
        main: { branch: "main" },
        gh: {
          branch: "gh-deploy",
          urls: [PAGES_URL],
          deployWorkflow: GH_WORKFLOW
        },
        ...overrides
      }
    },
    POLICY
  );
}

function makeEnvironment(root, overrides = {}) {
  return Object.freeze({
    root,
    gitDir: path.join(root, ".git"),
    currentBranch: "feature/example",
    repository: Object.freeze({
      owner: "Owner",
      repo: "repo",
      slug: "Owner/repo",
      pagesBasePath: "/repo/"
    }),
    localBranches: Object.freeze(["main", "gh-deploy"]),
    remoteBranches: Object.freeze([]),
    branchesKnown: true,
    workflows: Object.freeze([GH_WORKFLOW]),
    existingConfigText: null,
    existingConfig: null,
    existingConfigError: null,
    ...overrides
  });
}

function fakeStream(isTTY = false) {
  return {
    isTTY,
    text: "",
    write(chunk) {
      this.text += String(chunk);
      return true;
    }
  };
}

async function tempRoot(t) {
  const root = await mkdtemp(path.join(tmpdir(), "setup-maintainer-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

function configFile(root) {
  return path.join(root, ...POLICY.configPath.split("/"));
}

async function writeExisting(root, config) {
  const file = configFile(root);
  await mkdir(path.dirname(file), { recursive: true });
  const text = formatDeploymentConfig(config, POLICY);
  await writeFile(file, text);
  return text;
}

async function runCli(options) {
  const stdout = fakeStream();
  const stderr = fakeStream(options.interactive === true);
  const exitCode = await runSetupMaintainerCli({
    env: {},
    stdin: { isTTY: options.interactive === true },
    stdout,
    stderr,
    color: false,
    ...options
  });
  return { exitCode, stdout: stdout.text, stderr: stderr.text };
}

function scriptedAsk(answers) {
  const queue = [...answers];
  const questions = [];
  return {
    questions,
    queue,
    async ask(question) {
      questions.push(question);
      return queue.length === 0 ? null : queue.shift();
    }
  };
}

test("parseSetupArgs parses modes, inline values, and repeated URLs", () => {
  const help = parseSetupArgs(["-h"]);
  assert.equal(help.mode, "help");

  const check = parseSetupArgs(["--check", "--probe", "--json"]);
  assert.equal(check.mode, "check");
  assert.equal(check.probe, true);
  assert.equal(check.json, true);

  const print = parseSetupArgs(["--print"]);
  assert.equal(print.mode, "print");

  const resume = parseSetupArgs(["--resume"]);
  assert.equal(resume.mode, "checkpoints");
  assert.equal(parseSetupArgs(["--checkpoints"]).mode, "checkpoints");
  assert.equal(parseSetupArgs(["--skip-checkpoints"]).skipCheckpoints, true);
  assert.equal(
    parseSetupArgs(["--restart-checkpoints"]).restartCheckpoints,
    true
  );

  const setup = parseSetupArgs([
    "--main-branch=trunk",
    "--gh-branch",
    "pages",
    "--gh-url",
    PAGES_URL,
    `--gh-url=https://www.example.com/repo/`,
    "--no-netlify",
    "--no-render",
    "--dry-run"
  ]);
  assert.equal(setup.mode, "setup");
  assert.equal(setup.targets.main.branch, "trunk");
  assert.equal(setup.targets.gh.branch, "pages");
  assert.deepEqual(setup.targets.gh.urls, [
    PAGES_URL,
    "https://www.example.com/repo/"
  ]);
  assert.equal(setup.targets.netlify.disabled, true);
  assert.equal(setup.dryRun, true);
  assert.equal(Object.isFrozen(setup), true);
});

test("parseSetupArgs rejects conflicts and malformed flags", () => {
  const cases = [
    ["positional"],
    ["--"],
    ["--bogus"],
    ["--json=true"],
    ["--json", "--json"],
    ["--gh-branch"],
    ["--gh-branch", "--dry-run"],
    ["--gh-branch="],
    ["--gh-branch", "one", "--gh-branch", "two"],
    ["--help", "--json"],
    ["--check", "--print"],
    ["--check", "--yes"],
    ["--print", "--force"],
    ["--probe"],
    ["--resume", "--check"],
    ["--resume", "--skip-checkpoints"],
    ["--skip-checkpoints", "--restart-checkpoints"],
    ["--skip-checkpoints", "--yes"],
    ["--restart-checkpoints", "--dry-run"],
    ["--resume", "--gh-branch", "pages"],
    ["--dry-run", "--yes"],
    ["--no-gh", "--gh-branch", "pages"]
  ];
  for (const argv of cases) {
    assert.throws(
      () => parseSetupArgs(argv),
      (error) =>
        error instanceof SetupError &&
        error.code === "ARGUMENT_INVALID" &&
        error.issues.length > 0,
      argv.join(" ")
    );
  }
  assert.throws(() => parseSetupArgs("nope"), SetupError);
  assert.throws(() => parseSetupArgs([42]), SetupError);
});

test("buildConfigFromArgs builds only configured deployment targets", () => {
  const config = buildConfigFromArgs(
    parseSetupArgs([
      "--gh-branch",
      "gh-deploy",
      "--gh-url",
      PAGES_URL,
      "--gh-deploy-workflow",
      GH_WORKFLOW,
      "--render-branch",
      "render-deploy",
      "--render-url",
      RENDER_URL
    ])
  );
  assert.equal(config.targets.main.branch, "main");
  assert.equal(config.targets.gh.deployWorkflow, GH_WORKFLOW);
  assert.equal(config.targets.netlify, undefined);
  assert.equal(config.targets.render.urls[0], RENDER_URL);
});

test("buildConfigFromArgs reports missing and duplicate target values", () => {
  const cases = [
    [],
    ["--gh-url", PAGES_URL],
    ["--gh-branch", "gh-deploy"],
    ["--gh-branch", "bad branch", "--gh-url", PAGES_URL],
    ["--gh-branch", "gh-deploy", "--gh-url", "http://example.com/"],
    [
      "--gh-branch",
      "gh-deploy",
      "--gh-url",
      PAGES_URL,
      "--gh-deploy-workflow",
      "../deploy.yml"
    ],
    [
      "--gh-branch",
      "same",
      "--gh-url",
      PAGES_URL,
      "--netlify-branch",
      "same",
      "--netlify-url",
      NETLIFY_URL
    ],
    [
      "--gh-branch",
      "gh-deploy",
      "--gh-url",
      PAGES_URL,
      "--netlify-branch",
      "netlify-deployment",
      "--netlify-url",
      PAGES_URL
    ]
  ];
  for (const argv of cases) {
    assert.throws(
      () => buildConfigFromArgs(parseSetupArgs(argv)),
      (error) =>
        error instanceof SetupError && error.code === "SETUP_CONFIG_INVALID",
      argv.join(" ")
    );
  }
});

test("help, summary, diff, and warnings describe the config", async (t) => {
  const root = await tempRoot(t);
  const help = formatSetupHelp();
  assert.match(help, /New Maintainer Wizard/);
  assert.match(help, /manual checkpoints/);
  assert.match(help, /npm run setup:maintainer -- --resume/);
  assert.match(help, /--skip-checkpoints/);
  assert.match(help, /npm run setup:maintainer -- --check/);
  assert.match(help, /Exit codes: 0 success, 2/);
  assert.ok(help.includes(POLICY.configPath));

  const config = makeConfig({
    netlify: { branch: "netlify-deployment", urls: [NETLIFY_URL] }
  });
  const summary = formatConfigSummary(config);
  assert.match(summary, /branch main/);
  assert.match(summary, /branch gh-deploy/);
  assert.match(summary, /provider auto-deploy/);
  assert.match(summary, /Render.*not configured/);

  assert.deepEqual(diffConfig(null, config), ["create deployment config"]);
  assert.deepEqual(diffConfig(config, config), []);
  const changed = makeConfig({
    render: { branch: "render-deploy", urls: [RENDER_URL] }
  });
  assert.ok(diffConfig(config, changed).some((line) => line.includes("add render")));
  assert.ok(
    diffConfig(changed, config).some((line) => line.includes("remove render"))
  );
  const updated = validateDeploymentConfig(
    {
      version: POLICY.configVersion,
      targets: {
        main: { branch: "main" },
        gh: { branch: "pages", urls: [PAGES_URL] }
      }
    },
    POLICY
  );
  assert.deepEqual(diffConfig(makeConfig(), updated), ["update gh target"]);

  const environment = makeEnvironment(root);
  assert.deepEqual(configWarnings(config, environment), [
    "netlify branch netlify-deployment does not exist yet; the first release will bootstrap it."
  ]);
  assert.deepEqual(
    configWarnings(config, { ...environment, branchesKnown: false }),
    []
  );
});

test("detectEnvironment reads repository, branches, workflows, and config", async (t) => {
  const root = await tempRoot(t);
  const config = makeConfig();
  await writeExisting(root, config);
  const workflowDir = path.join(
    root,
    path.dirname(POLICY.configPath),
    "workflows"
  );
  await mkdir(workflowDir, { recursive: true });
  await writeFile(path.join(workflowDir, GH_WORKFLOW), "name: deploy\n");
  await writeFile(path.join(workflowDir, "notes.txt"), "ignore\n");

  const run = async (command, args) => {
    assert.equal(command, "git");
    const key = args.join(" ");
    const stdoutByKey = new Map([
      ["rev-parse --show-toplevel", `${root}\n`],
      ["symbolic-ref --quiet --short HEAD", "feature/example\n"],
      [
        "remote get-url origin",
        `https://${HOST}.com/Owner/repo.git\n`
      ],
      ["for-each-ref --format=%(refname:short) refs/heads", "main\ngh-deploy\n"],
      [
        "for-each-ref --format=%(refname) refs/remotes/origin",
        "refs/remotes/origin/HEAD\nrefs/remotes/origin/main\nrefs/remotes/origin/netlify-deployment\n"
      ]
    ]);
    return { code: 0, stdout: stdoutByKey.get(key) ?? "", stderr: "" };
  };

  const environment = await detectEnvironment({ cwd: root, run });
  assert.equal(environment.root, root);
  assert.equal(environment.currentBranch, "feature/example");
  assert.equal(environment.repository.slug, "Owner/repo");
  assert.deepEqual(environment.localBranches, ["main", "gh-deploy"]);
  assert.deepEqual(environment.remoteBranches, ["main", "netlify-deployment"]);
  assert.deepEqual(environment.workflows, [GH_WORKFLOW]);
  assert.equal(environment.existingConfig.targets.gh.branch, "gh-deploy");
  assert.equal(environment.existingConfigError, null);
});

test("detectEnvironment handles missing repo, invalid config, and read errors", async (t) => {
  const root = await tempRoot(t);
  await assert.rejects(
    detectEnvironment({
      cwd: root,
      run: async () => ({ code: 1, stdout: "", stderr: "not a repo" })
    }),
    (error) => error instanceof SetupError && error.code === "REPOSITORY_NOT_FOUND"
  );

  const file = configFile(root);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, "{not json");
  const run = async (command, args) => ({
    code: 0,
    stdout:
      args[0] === "rev-parse"
        ? `${root}\n`
        : args[0] === "symbolic-ref"
          ? "main\n"
          : "",
    stderr: ""
  });
  const invalid = await detectEnvironment({ cwd: root, run });
  assert.equal(invalid.existingConfig, null);
  assert.ok(invalid.existingConfigError instanceof Error);
  assert.deepEqual(invalid.workflows, []);

  const denied = Object.assign(new Error("denied"), { code: "EACCES" });
  await assert.rejects(
    detectEnvironment({
      cwd: root,
      run,
      readdirImpl: async () => {
        throw denied;
      }
    }),
    (error) =>
      error instanceof SetupError &&
      error.code === "WORKFLOW_DIRECTORY_READ_FAILED"
  );
  await assert.rejects(
    detectEnvironment({
      cwd: root,
      run,
      readdirImpl: async () => [],
      readFileImpl: async () => {
        throw denied;
      }
    }),
    (error) => error instanceof SetupError && error.code === "CONFIG_READ_FAILED"
  );
});

test("writeConfigAtomic writes canonical config and rejects unsafe paths", async (t) => {
  const root = await tempRoot(t);
  const config = makeConfig();
  const written = await writeConfigAtomic(root, config);
  assert.equal(written, configFile(root));
  assert.equal(
    await readFile(written, "utf8"),
    formatDeploymentConfig(config, POLICY)
  );
  const entries = await readdir(path.dirname(written));
  assert.deepEqual(
    entries.filter((name) => name.includes(".tmp-")),
    []
  );

  const updated = makeConfig({
    render: { branch: "render-deploy", urls: [RENDER_URL] }
  });
  await writeConfigAtomic(root, updated);
  assert.equal(
    parseDeploymentConfig(await readFile(written, "utf8"), POLICY).targets
      .render.branch,
    "render-deploy"
  );

  const directoryRoot = await tempRoot(t);
  await mkdir(configFile(directoryRoot), { recursive: true });
  await assert.rejects(
    writeConfigAtomic(directoryRoot, config),
    (error) => error instanceof SetupError && error.code === "CONFIG_NOT_FILE"
  );

  const symlinkRoot = await tempRoot(t);
  const target = path.join(symlinkRoot, "target.json");
  await writeFile(target, "{}\n");
  await mkdir(path.dirname(configFile(symlinkRoot)), { recursive: true });
  try {
    await symlink(target, configFile(symlinkRoot));
  } catch {
    t.skip("symlinks are unavailable in this environment");
    return;
  }
  await assert.rejects(
    writeConfigAtomic(symlinkRoot, config),
    (error) => error instanceof SetupError && error.code === "CONFIG_SYMLINK"
  );
});

test("CLI help, print, and check support human and JSON output", async (t) => {
  const root = await tempRoot(t);
  const config = makeConfig();
  const text = await writeExisting(root, config);
  const environment = makeEnvironment(root, {
    existingConfigText: text,
    existingConfig: config
  });

  const help = await runCli({ argv: ["--help"], environment });
  assert.equal(help.exitCode, 0);
  assert.match(help.stdout, /New Maintainer Wizard/);

  const print = await runCli({ argv: ["--print"], environment });
  assert.equal(print.exitCode, 0);
  assert.equal(print.stdout, text);

  const printJson = await runCli({
    argv: ["--print", "--json"],
    environment
  });
  assert.equal(printJson.exitCode, 0);
  assert.equal(JSON.parse(printJson.stdout).type, "setup:print");

  const check = await runCli({ argv: ["--check"], environment });
  assert.equal(check.exitCode, 0);
  assert.match(check.stdout, /check passed/);
  assert.match(check.stdout, /\[ok\] Main branch/);

  const checkJson = await runCli({
    argv: ["--check", "--json"],
    environment
  });
  const payload = JSON.parse(checkJson.stdout);
  assert.equal(payload.type, "setup:check");
  assert.equal(payload.schemaVersion, POLICY.jsonSchemaVersion);
});

test("CLI check reports missing config, invalid config, and failed checks", async (t) => {
  const root = await tempRoot(t);
  const missing = await runCli({
    argv: ["--check", "--json"],
    environment: makeEnvironment(root)
  });
  assert.equal(missing.exitCode, 2);
  assert.equal(JSON.parse(missing.stdout).code, "CONFIG_MISSING");

  const invalid = await runCli({
    argv: ["--print"],
    environment: makeEnvironment(root, {
      existingConfigText: "{bad",
      existingConfigError: Object.assign(new Error("bad config"), {
        issues: ["bad config"]
      })
    })
  });
  assert.equal(invalid.exitCode, 2);
  assert.match(invalid.stderr, /bad config/);

  const config = makeConfig({
    netlify: { branch: "netlify-deployment", urls: [NETLIFY_URL] }
  });
  const failed = await runCli({
    argv: ["--check", "--json"],
    environment: makeEnvironment(root, {
      existingConfigText: formatDeploymentConfig(config, POLICY),
      existingConfig: config,
      workflows: Object.freeze([]),
      localBranches: Object.freeze(["feature/example"])
    })
  });
  assert.equal(failed.exitCode, 2);
  const payload = JSON.parse(failed.stdout);
  assert.match(payload.message, /check failed/);
  assert.ok(payload.checks.some((check) => check.status === "error"));
  assert.ok(payload.checks.some((check) => check.status === "warn"));
});

test("CLI check probe reports HTTP success, failure, and network errors", async (t) => {
  const root = await tempRoot(t);
  const config = makeConfig({
    netlify: { branch: "netlify-deployment", urls: [NETLIFY_URL] }
  });
  const environment = makeEnvironment(root, {
    existingConfigText: formatDeploymentConfig(config, POLICY),
    existingConfig: config,
    localBranches: Object.freeze(["main", "gh-deploy", "netlify-deployment"])
  });

  const ok = await runCli({
    argv: ["--check", "--probe", "--json"],
    environment,
    fetchImpl: async () => ({
      status: 200,
      body: { cancel: async () => {} }
    })
  });
  assert.equal(ok.exitCode, 0);
  assert.equal(JSON.parse(ok.stdout).probes.length, 2);

  const failed = await runCli({
    argv: ["--check", "--probe", "--json"],
    environment,
    fetchImpl: async (url) => {
      if (url.includes("netlify")) {
        throw new Error("offline");
      }
      return { status: 503, body: { cancel: async () => {} } };
    }
  });
  assert.equal(failed.exitCode, 2);
  const payload = JSON.parse(failed.stdout);
  assert.ok(payload.probes.every((probe) => probe.ok === false));
  assert.match(payload.checks.map((check) => check.detail).join("\n"), /offline/);
});

test("CLI non-interactive setup previews, guards, writes, and replaces", async (t) => {
  const root = await tempRoot(t);
  const argv = [
    "--gh-branch",
    "gh-deploy",
    "--gh-url",
    PAGES_URL,
    "--gh-deploy-workflow",
    GH_WORKFLOW
  ];

  const dryRun = await runCli({
    argv: [...argv, "--dry-run", "--json"],
    environment: makeEnvironment(root)
  });
  assert.equal(dryRun.exitCode, 0);
  assert.equal(JSON.parse(dryRun.stdout).type, "setup:dry-run");
  await assert.rejects(readFile(configFile(root), "utf8"), /ENOENT/);

  const unconfirmed = await runCli({
    argv,
    environment: makeEnvironment(root)
  });
  assert.equal(unconfirmed.exitCode, 2);
  assert.match(unconfirmed.stderr, /requires --yes/);

  const written = await runCli({
    argv: [...argv, "--yes"],
    environment: makeEnvironment(root)
  });
  assert.equal(written.exitCode, 0);
  assert.match(written.stdout, /Wrote deployment config/);
  assert.match(written.stdout, /Finish manual checkpoints/);
  const writtenConfig = parseDeploymentConfig(
    await readFile(configFile(root), "utf8"),
    POLICY
  );
  assert.equal(writtenConfig.targets.gh.branch, "gh-deploy");

  const identical = await runCli({
    argv: [...argv, "--dry-run"],
    environment: makeEnvironment(root, {
      existingConfigText: formatDeploymentConfig(writtenConfig, POLICY),
      existingConfig: writtenConfig
    })
  });
  assert.equal(identical.exitCode, 0);
  assert.match(identical.stdout, /already up to date/);

  const replacementArgv = [
    "--gh-branch",
    "pages",
    "--gh-url",
    PAGES_URL,
    "--gh-deploy-workflow",
    GH_WORKFLOW
  ];
  const replacementEnvironment = makeEnvironment(root, {
    existingConfigText: formatDeploymentConfig(writtenConfig, POLICY),
    existingConfig: writtenConfig,
    localBranches: Object.freeze(["main", "gh-deploy", "pages"])
  });
  const needsForce = await runCli({
    argv: [...replacementArgv, "--yes", "--json"],
    environment: replacementEnvironment
  });
  assert.equal(needsForce.exitCode, 2);
  assert.equal(JSON.parse(needsForce.stdout).code, "CONFIG_EXISTS");

  const needsYes = await runCli({
    argv: [...replacementArgv, "--force", "--json"],
    environment: replacementEnvironment
  });
  assert.equal(needsYes.exitCode, 2);
  assert.equal(JSON.parse(needsYes.stdout).code, "CONFIRMATION_REQUIRED");

  const replaced = await runCli({
    argv: [...replacementArgv, "--force", "--yes"],
    environment: replacementEnvironment
  });
  assert.equal(replaced.exitCode, 0);
  assert.equal(
    parseDeploymentConfig(await readFile(configFile(root), "utf8"), POLICY)
      .targets.gh.branch,
    "pages"
  );
});

test("CLI rejects missing workflow, missing main, and non-terminal setup", async (t) => {
  const root = await tempRoot(t);
  const argv = [
    "--gh-branch",
    "gh-deploy",
    "--gh-url",
    PAGES_URL,
    "--gh-deploy-workflow",
    GH_WORKFLOW,
    "--dry-run",
    "--json"
  ];
  const missingWorkflow = await runCli({
    argv,
    environment: makeEnvironment(root, { workflows: Object.freeze([]) })
  });
  assert.equal(missingWorkflow.exitCode, 2);
  assert.equal(
    JSON.parse(missingWorkflow.stdout).code,
    "DEPLOY_WORKFLOW_MISSING"
  );

  const missingMain = await runCli({
    argv,
    environment: makeEnvironment(root, {
      localBranches: Object.freeze(["gh-deploy"])
    })
  });
  assert.equal(missingMain.exitCode, 2);
  assert.equal(JSON.parse(missingMain.stdout).code, "MAIN_BRANCH_NOT_FOUND");

  const nonTerminal = await runCli({
    argv: ["--json"],
    environment: makeEnvironment(root),
    interactive: false
  });
  assert.equal(nonTerminal.exitCode, 2);
  assert.equal(
    JSON.parse(nonTerminal.stdout).code,
    "INTERACTIVE_TERMINAL_REQUIRED"
  );
});

test("interactive wizard writes detected defaults after review", async (t) => {
  const root = await tempRoot(t);
  const scripted = scriptedAsk([
    "",
    "n",
    "n",
    "",
    "",
    "",
    "",
    ""
  ]);
  const result = await runCli({
    argv: ["--skip-checkpoints"],
    environment: makeEnvironment(root),
    interactive: true,
    ask: scripted.ask
  });
  assert.equal(result.exitCode, 0);
  assert.deepEqual(scripted.queue, []);
  assert.match(result.stderr, /Step 1 of 5/);
  assert.match(result.stdout, /Finish manual checkpoints/);
  await assert.rejects(
    readFile(setupProgressPath(makeEnvironment(root)), "utf8"),
    /ENOENT/
  );
  assert.match(result.stderr, /Step 5 of 5: Review/);
  assert.match(result.stdout, /Wrote deployment config/);
  const config = parseDeploymentConfig(
    await readFile(configFile(root), "utf8"),
    POLICY
  );
  assert.equal(config.targets.gh.urls[0], PAGES_URL);
  assert.equal(config.targets.netlify, undefined);
});

test("interactive wizard retries invalid input, edits, and cancels safely", async (t) => {
  const root = await tempRoot(t);
  const existing = makeConfig();
  const existingText = await writeExisting(root, existing);
  const scripted = scriptedAsk([
    "",
    "maybe",
    "n",
    "n",
    "bad branch",
    "",
    "main",
    "",
    "http://example.com/",
    "https://example.com/repo/",
    "missing.yml",
    "",
    "x",
    "e",
    "",
    "y",
    "n",
    "",
    "",
    "",
    "",
    NETLIFY_URL,
    "",
    "",
    "c"
  ]);
  const result = await runCli({
    argv: [],
    environment: makeEnvironment(root, {
      existingConfigText: existingText,
      existingConfig: existing
    }),
    interactive: true,
    ask: scripted.ask
  });
  assert.equal(result.exitCode, 0);
  assert.deepEqual(scripted.queue, []);
  assert.match(result.stderr, /Enter y or n/);
  assert.match(result.stderr, /already used by main/);
  assert.match(result.stderr, /was not found in the repository/);
  assert.match(result.stdout, /Setup cancelled/);
  assert.equal(await readFile(configFile(root), "utf8"), existingText);
});

test("interactive wizard confirms missing main and handles unchanged config", async (t) => {
  const root = await tempRoot(t);
  const scripted = scriptedAsk([
    "",
    "n",
    "n",
    "missing-main",
    "n",
    "",
    "",
    "",
    "",
    "c"
  ]);
  const cancelled = await runCli({
    argv: [],
    environment: makeEnvironment(root),
    interactive: true,
    ask: scripted.ask
  });
  assert.equal(cancelled.exitCode, 0);
  assert.deepEqual(scripted.queue, []);
  assert.match(cancelled.stderr, /Main branch missing-main was not found/);

  const existing = makeConfig();
  const existingText = await writeExisting(root, existing);
  const unchangedScript = scriptedAsk([
    "",
    "n",
    "n",
    "",
    "",
    "",
    "",
    "d"
  ]);
  const unchanged = await runCli({
    argv: ["--skip-checkpoints"],
    environment: makeEnvironment(root, {
      existingConfigText: existingText,
      existingConfig: existing
    }),
    interactive: true,
    ask: unchangedScript.ask
  });
  assert.equal(unchanged.exitCode, 0);
  assert.deepEqual(unchangedScript.queue, []);
  assert.match(unchanged.stderr, /Changes: none/);
  assert.match(unchanged.stdout, /already up to date/);
});

test("interactive wizard aborts on EOF without writing", async (t) => {
  const root = await tempRoot(t);
  const result = await runCli({
    argv: ["--json"],
    environment: makeEnvironment(root),
    interactive: true,
    ask: async () => null
  });
  assert.equal(result.exitCode, 2);
  assert.equal(JSON.parse(result.stdout).code, "SETUP_ABORTED");
  await assert.rejects(readFile(configFile(root), "utf8"), /ENOENT/);
});

test("CLI converts unexpected write failures to exit code 1", async (t) => {
  const root = await tempRoot(t);
  const fileRoot = path.join(root, "not-a-directory");
  await writeFile(fileRoot, "x");
  const result = await runCli({
    argv: [
      "--gh-branch",
      "gh-deploy",
      "--gh-url",
      PAGES_URL,
      "--gh-deploy-workflow",
      GH_WORKFLOW,
      "--yes",
      "--json"
    ],
    environment: makeEnvironment(fileRoot)
  });
  assert.equal(result.exitCode, 1);
  assert.equal(JSON.parse(result.stdout).code, "SETUP_FAILED");
});

test("verifyManualCheckpoint rechecks URLs, Pages settings, and committed config", async (t) => {
  const root = await tempRoot(t);
  const config = makeConfig({
    netlify: { branch: "netlify-deployment", urls: [NETLIFY_URL] }
  });
  const environment = makeEnvironment(root);
  const publicCheckpoint = {
    role: "netlify",
    verify: { kind: "public-url" }
  };

  const live = await verifyManualCheckpoint(publicCheckpoint, {
    config,
    environment,
    fetchImpl: async (url) =>
      url.includes(POLICY.markerFile)
        ? {
            status: 200,
            text: async () =>
              JSON.stringify({ version: 1, commit: "a".repeat(40) })
          }
        : { status: 200, body: { cancel: async () => {} } }
  });
  assert.equal(live.status, "pass");

  const markerMissing = await verifyManualCheckpoint(publicCheckpoint, {
    config,
    environment,
    fetchImpl: async (url) =>
      url.includes(POLICY.markerFile)
        ? { status: 404, text: async () => "missing" }
        : { status: 200, body: { cancel: async () => {} } }
  });
  assert.equal(markerMissing.status, "inconclusive");
  assert.match(markerMissing.detail, /production branch is netlify-deployment/);

  const unavailable = await verifyManualCheckpoint(publicCheckpoint, {
    config,
    environment,
    fetchImpl: async () => ({ status: 404, body: { cancel: async () => {} } })
  });
  assert.equal(unavailable.status, "fail");

  const offline = await verifyManualCheckpoint(publicCheckpoint, {
    config,
    environment,
    fetchImpl: async () => {
      throw new Error("offline");
    }
  });
  assert.equal(offline.status, "fail");
  assert.match(offline.detail, /offline/);

  const noFetch = await verifyManualCheckpoint(publicCheckpoint, {
    config,
    environment,
    fetchImpl: null
  });
  assert.equal(noFetch.status, "inconclusive");

  const pagesCheckpoint = {
    role: "gh",
    verify: { kind: `${HOST}-pages` }
  };
  const ghData = new Map([
    ["repos/Owner/repo/actions/permissions", { enabled: true }],
    [
      "repos/Owner/repo/pages",
      { build_type: "workflow", html_url: PAGES_URL }
    ],
    [
      `repos/Owner/repo/environments/${HOST}-pages`,
      {
        deployment_branch_policy: {
          protected_branches: false,
          custom_branch_policies: true
        }
      }
    ],
    [
      `repos/Owner/repo/environments/${HOST}-pages/deployment-branch-policies`,
      { branch_policies: [{ name: "gh-deploy" }] }
    ]
  ]);
  const pagesPass = await verifyManualCheckpoint(pagesCheckpoint, {
    config,
    environment,
    run: async (command, args) => {
      assert.equal(command, "gh");
      assert.equal(args[0], "api");
      return {
        code: 0,
        stdout: JSON.stringify(ghData.get(args[1])),
        stderr: ""
      };
    }
  });
  assert.equal(pagesPass.status, "pass");

  const actionsDisabled = await verifyManualCheckpoint(pagesCheckpoint, {
    config,
    environment,
    run: async () => ({
      code: 0,
      stdout: JSON.stringify({ enabled: false }),
      stderr: ""
    })
  });
  assert.equal(actionsDisabled.status, "fail");
  assert.match(actionsDisabled.detail, /Actions are disabled/);

  const pagesMissing = await verifyManualCheckpoint(pagesCheckpoint, {
    config,
    environment,
    run: async (command, args) =>
      args[1].endsWith("/actions/permissions")
        ? {
            code: 0,
            stdout: JSON.stringify({ enabled: true }),
            stderr: ""
          }
        : { code: 1, stdout: "", stderr: "HTTP 404: Not Found" }
  });
  assert.equal(pagesMissing.status, "fail");
  assert.match(pagesMissing.detail, /Pages is not configured/);

  const ghUnavailable = await verifyManualCheckpoint(pagesCheckpoint, {
    config,
    environment,
    run: async () => ({
      code: 1,
      stdout: "",
      stderr: "gh auth login required"
    })
  });
  assert.equal(ghUnavailable.status, "inconclusive");

  const commitCheckpoint = { verify: { kind: "config-committed" } };
  const makeGitRun = (overrides = {}) => async (command, args) => {
    assert.equal(command, "git");
    const key = args.join(" ");
    const ok = (stdout = "") => ({ code: 0, stdout, stderr: "" });
    const fail = () => ({ code: 1, stdout: "", stderr: "" });
    if (key.startsWith("fetch ")) {
      return ok();
    }
    if (key === "symbolic-ref --quiet --short HEAD") {
      return ok("feature/example\n");
    }
    if (key === `status --porcelain -- ${POLICY.configPath}`) {
      return ok(overrides.status ?? "");
    }
    if (key.startsWith("ls-files ")) {
      return ok(`${POLICY.configPath}\n`);
    }
    if (key === `show HEAD:${POLICY.configPath}`) {
      return ok(formatDeploymentConfig(config, POLICY));
    }
    if (key === "merge-base --is-ancestor HEAD origin/main") {
      return overrides.contained === false ? fail() : ok();
    }
    if (key === "merge-base --is-ancestor HEAD main") {
      return fail();
    }
    if (key === "rev-parse --abbrev-ref --symbolic-full-name @{upstream}") {
      return ok("origin/feature/example\n");
    }
    if (key === "merge-base --is-ancestor HEAD origin/feature/example") {
      return ok();
    }
    return fail();
  };

  const committed = await verifyManualCheckpoint(commitCheckpoint, {
    config,
    environment,
    run: makeGitRun()
  });
  assert.equal(committed.status, "pass");

  const uncommitted = await verifyManualCheckpoint(commitCheckpoint, {
    config,
    environment,
    run: makeGitRun({ status: ` M ${POLICY.configPath}\n` })
  });
  assert.equal(uncommitted.status, "fail");
  assert.match(uncommitted.detail, /uncommitted changes/);

  const pushedNotMerged = await verifyManualCheckpoint(commitCheckpoint, {
    config,
    environment,
    run: makeGitRun({ contained: false })
  });
  assert.equal(pushedNotMerged.status, "fail");
  assert.match(pushedNotMerged.detail, /merge it into main/);

  const noGit = await verifyManualCheckpoint(commitCheckpoint, {
    config,
    environment,
    run: null
  });
  assert.equal(noGit.status, "inconclusive");
});

test("interactive checkpoints pause, resume, complete, and clear progress", async (t) => {
  const root = await tempRoot(t);
  const config = makeConfig();
  const existingText = await writeExisting(root, config);
  const environment = makeEnvironment(root, {
    existingConfigText: existingText,
    existingConfig: config
  });

  const pausedScript = scriptedAsk(["q"]);
  const paused = await runCli({
    argv: ["--resume", "--json"],
    environment,
    interactive: true,
    ask: pausedScript.ask
  });
  assert.equal(paused.exitCode, 0);
  assert.deepEqual(pausedScript.queue, []);
  const pausedPayload = JSON.parse(paused.stdout);
  assert.equal(pausedPayload.type, "setup:paused");
  assert.equal(pausedPayload.checkpoints.pending, 2);
  assert.equal(pausedPayload.progressPath, setupProgressPath(environment));
  assert.match(paused.stderr, /Manual checkpoints/);
  assert.match(paused.stderr, /Checkpoint 1 of 2/);
  assert.notEqual(
    await loadSetupProgress({ environment, policy: POLICY }),
    null
  );

  const completedScript = scriptedAsk(["r", "d", "d"]);
  const completed = await runCli({
    argv: ["--json"],
    environment,
    interactive: true,
    ask: completedScript.ask
  });
  assert.equal(completed.exitCode, 0);
  assert.deepEqual(completedScript.queue, []);
  const completedPayload = JSON.parse(completed.stdout);
  assert.equal(completedPayload.type, "setup:complete");
  assert.equal(completedPayload.checkpoints.complete, 2);
  assert.equal(completedPayload.progressPath, null);
  assert.match(completed.stderr, /Saved checkpoint progress found/);
  assert.equal(await loadSetupProgress({ environment, policy: POLICY }), null);
});

test("interactive checkpoints support skip, edit, restart, and invalid progress", async (t) => {
  const root = await tempRoot(t);
  const config = makeConfig();
  const existingText = await writeExisting(root, config);
  const environment = makeEnvironment(root, {
    existingConfigText: existingText,
    existingConfig: config
  });

  const skippedScript = scriptedAsk(["s", "s"]);
  const skipped = await runCli({
    argv: ["--checkpoints"],
    environment,
    interactive: true,
    ask: skippedScript.ask
  });
  assert.equal(skipped.exitCode, 0);
  assert.deepEqual(skippedScript.queue, []);
  assert.match(skipped.stdout, /Setup finished with 2 skipped checkpoints/);
  assert.match(skipped.stdout, /Checkpoint .* skipped/);
  assert.match(skipped.stdout, /Resume manual checkpoints/);
  assert.notEqual(
    await loadSetupProgress({ environment, policy: POLICY }),
    null
  );

  const editScript = scriptedAsk([
    "e",
    "",
    "n",
    "n",
    "",
    "",
    "",
    "",
    "",
    "s",
    "s"
  ]);
  const edited = await runCli({
    argv: ["--resume"],
    environment,
    interactive: true,
    ask: editScript.ask
  });
  assert.equal(edited.exitCode, 0);
  assert.deepEqual(editScript.queue, []);
  assert.match(edited.stderr, /Step 1 of 5/);
  assert.match(edited.stdout, /2 skipped checkpoints/);

  await writeFile(setupProgressPath(environment), "{bad");
  const invalid = await runCli({
    argv: ["--resume", "--json"],
    environment,
    interactive: true,
    ask: async () => "q"
  });
  assert.equal(invalid.exitCode, 2);
  assert.equal(JSON.parse(invalid.stdout).code, "SETUP_PROGRESS_INVALID");

  const restartScript = scriptedAsk(["q"]);
  const restarted = await runCli({
    argv: ["--resume", "--restart-checkpoints", "--json"],
    environment,
    interactive: true,
    ask: restartScript.ask
  });
  assert.equal(restarted.exitCode, 0);
  assert.equal(JSON.parse(restarted.stdout).checkpoints.pending, 2);
  assert.notEqual(
    await loadSetupProgress({ environment, policy: POLICY }),
    null
  );

  const configOnlyScript = scriptedAsk(["", "n", "n", "", "", "", "", ""]);
  const configOnly = await runCli({
    argv: ["--skip-checkpoints"],
    environment,
    interactive: true,
    ask: configOnlyScript.ask
  });
  assert.equal(configOnly.exitCode, 0);
  assert.deepEqual(configOnlyScript.queue, []);
  assert.match(configOnly.stdout, /already up to date/);
  assert.notEqual(
    await loadSetupProgress({ environment, policy: POLICY }),
    null
  );
});

test("resume reopens saved config when deployment config is missing", async (t) => {
  const root = await tempRoot(t);
  const config = makeConfig();
  const environment = makeEnvironment(root);
  const checkpoints = buildManualCheckpoints({
    config,
    environment,
    policy: POLICY
  });
  const progress = reconcileSetupProgress(null, {
    config,
    checkpoints,
    policy: POLICY,
    now: () => new Date("2026-12-27T12:00:00.000Z")
  });
  await saveSetupProgress({ environment, progress });

  const scripted = scriptedAsk([
    "",
    "n",
    "n",
    "",
    "",
    "",
    "",
    "",
    "d",
    "d"
  ]);
  const result = await runCli({
    argv: ["--resume", "--json"],
    environment,
    interactive: true,
    ask: scripted.ask
  });
  assert.equal(result.exitCode, 0);
  assert.deepEqual(scripted.queue, []);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.type, "setup:complete");
  assert.equal(payload.changed, true);
  assert.equal(payload.checkpoints.complete, 2);
  assert.match(result.stderr, /reopen the saved config/);
  assert.equal(
    parseDeploymentConfig(await readFile(configFile(root), "utf8"), POLICY)
      .targets.gh.branch,
    "gh-deploy"
  );
  assert.equal(await loadSetupProgress({ environment, policy: POLICY }), null);
});

test("saved checkpoint progress mismatch can be discarded", async (t) => {
  const root = await tempRoot(t);
  const config = makeConfig();
  const existingText = await writeExisting(root, config);
  const environment = makeEnvironment(root, {
    existingConfigText: existingText,
    existingConfig: config,
    localBranches: Object.freeze(["main", "gh-deploy", "pages"])
  });
  const savedConfig = makeConfig({
    gh: { branch: "pages", urls: [PAGES_URL], deployWorkflow: GH_WORKFLOW }
  });
  const checkpoints = buildManualCheckpoints({
    config: savedConfig,
    environment,
    policy: POLICY
  });
  await saveSetupProgress({
    environment,
    progress: reconcileSetupProgress(null, {
      config: savedConfig,
      checkpoints,
      policy: POLICY
    })
  });

  const scripted = scriptedAsk(["d", "", "n", "n", "", "", "", "", "", "q"]);
  const result = await runCli({
    argv: ["--json"],
    environment,
    interactive: true,
    ask: scripted.ask
  });
  assert.equal(result.exitCode, 0);
  assert.deepEqual(scripted.queue, []);
  assert.equal(JSON.parse(result.stdout).type, "setup:paused");
  assert.match(result.stderr, /does not match the current config/);
});
