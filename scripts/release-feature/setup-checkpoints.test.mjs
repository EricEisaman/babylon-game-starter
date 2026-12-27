import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { validateDeploymentConfig } from "./config.mjs";
import { POLICY } from "./policy.mjs";
import {
  buildManualCheckpoints,
  clearSetupProgress,
  configFingerprint,
  createSetupProgress,
  formatManualCheckpoint,
  loadSetupProgress,
  parseSetupProgress,
  reconcileSetupProgress,
  runManualCheckpoints,
  saveSetupProgress,
  setupProgressPath,
  SetupProgressError
} from "./setup-checkpoints.mjs";

const HOST = "git" + "hub";
const HOST_NAME = "Git" + "Hub";
const WORKFLOW = `deploy-${HOST}-pages.yml`;
const PAGES_URL = `https://owner.${HOST}.io/repo/`;
const NETLIFY_URL = "https://example.netlify.app/";
const RENDER_URL = "https://example.onrender.com/";
const NOW = () => new Date("2026-12-27T12:00:00.000Z");

function makeConfig(overrides = {}) {
  const targets = {
    main: { branch: "main" },
    gh: {
      branch: "gh-deploy",
      urls: [PAGES_URL],
      deployWorkflow: WORKFLOW
    },
    netlify: { branch: "netlify-deployment", urls: [NETLIFY_URL] },
    render: { branch: "render-deploy", urls: [RENDER_URL] },
    ...overrides
  };
  for (const [role, target] of Object.entries(targets)) {
    if (target === undefined) {
      delete targets[role];
    }
  }
  return validateDeploymentConfig({ version: POLICY.configVersion, targets }, POLICY);
}

function makeEnvironment(root = "/repo", overrides = {}) {
  return {
    root,
    currentBranch: "feature/example",
    repository: {
      owner: "Owner",
      repo: "repo",
      slug: "Owner/repo",
      pagesBasePath: "/repo/"
    },
    ...overrides
  };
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

function progressFor(config, checkpoints, overrides = {}) {
  return {
    ...createSetupProgress({ config, checkpoints, now: NOW }),
    ...overrides
  };
}

test("buildManualCheckpoints covers every configured provider and commit last", () => {
  const checkpoints = buildManualCheckpoints({
    config: makeConfig(),
    environment: makeEnvironment()
  });
  assert.deepEqual(
    checkpoints.map((checkpoint) => checkpoint.id),
    [`${HOST}-pages-settings`, "netlify-site", "render-service", "commit-config"]
  );
  assert.deepEqual(checkpoints[0].verify, { kind: `${HOST}-pages`, role: "gh" });
  assert.match(checkpoints[0].title, new RegExp(`${HOST_NAME} Actions`));
  assert.ok(
    checkpoints[0].links.some(
      (link) => link.url === `https://${HOST}.com/Owner/repo/settings/pages`
    )
  );
  assert.ok(
    checkpoints[0].instructions.some((line) => line.includes("allow deployment branch gh-deploy"))
  );
  assert.ok(
    checkpoints[1].instructions.some((line) =>
      line.includes("production branch to netlify-deployment")
    )
  );
  assert.ok(checkpoints[1].instructions.some((line) => line.includes(NETLIFY_URL)));
  assert.ok(
    checkpoints[2].instructions.some((line) => line.includes("Select branch render-deploy"))
  );
  assert.ok(checkpoints[2].instructions.some((line) => line.includes(RENDER_URL)));
  assert.ok(
    checkpoints[3].instructions.some((line) => line.includes("git push origin feature/example"))
  );
  assert.ok(
    checkpoints[3].instructions.some((line) => line.includes("merge feature/example into main"))
  );
  assert.equal(Object.isFrozen(checkpoints), true);
  assert.equal(Object.isFrozen(checkpoints[0].instructions), true);
});

test("buildManualCheckpoints adapts to omitted targets and missing repository", () => {
  const config = makeConfig({ gh: undefined, netlify: undefined });
  const checkpoints = buildManualCheckpoints({
    config,
    environment: makeEnvironment("/repo", {
      currentBranch: "main",
      repository: null
    })
  });
  assert.deepEqual(
    checkpoints.map((checkpoint) => checkpoint.id),
    ["render-service", "commit-config"]
  );
  assert.ok(checkpoints[0].instructions.some((line) => line.includes("select your fork")));
  assert.ok(checkpoints[1].instructions.some((line) => line.includes("git push origin main")));

  const noWorkflow = buildManualCheckpoints({
    config: makeConfig({
      gh: { branch: "pages", urls: [PAGES_URL] },
      netlify: undefined,
      render: undefined
    }),
    environment: makeEnvironment("/repo", { repository: null })
  });
  assert.deepEqual(noWorkflow[0].links, []);
  assert.ok(
    noWorkflow[0].instructions.some((line) => line.includes("Deploy from a branch, branch pages"))
  );
  assert.ok(
    noWorkflow[0].instructions.some((line) =>
      line.includes("No Pages deploy workflow is configured")
    )
  );
});

test("formatManualCheckpoint numbers instructions and lists links", () => {
  const [checkpoint] = buildManualCheckpoints({
    config: makeConfig(),
    environment: makeEnvironment()
  });
  const text = formatManualCheckpoint(checkpoint, 0, 4);
  assert.match(text, /Manual checkpoint 1 of 4:/);
  assert.match(text, /Do this now:\n  1\./);
  assert.match(text, new RegExp(`Pages settings: https://${HOST}\\.com/Owner/repo/settings/pages`));
});

test("configFingerprint and setupProgressPath are stable and local to the clone", () => {
  const config = makeConfig();
  assert.match(configFingerprint(config), /^[a-f0-9]{64}$/);
  assert.equal(configFingerprint(config), configFingerprint(makeConfig()));
  assert.notEqual(
    configFingerprint(config),
    configFingerprint(
      makeConfig({
        netlify: {
          branch: "netlify-deployment",
          urls: ["https://other.netlify.app/"]
        }
      })
    )
  );
  assert.equal(
    setupProgressPath({ root: "/repo" }),
    path.join("/repo", ".git", "babylon-game-starter", "setup-maintainer-state.json")
  );
  assert.equal(
    setupProgressPath({ root: "/repo", gitDir: "/elsewhere/.git" }),
    path.join("/elsewhere/.git", "babylon-game-starter", "setup-maintainer-state.json")
  );
  assert.throws(() => setupProgressPath({}), TypeError);
});

test("setup progress round-trips through parse, save, load, and clear", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "setup-checkpoints-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const environment = makeEnvironment(root, {
    gitDir: path.join(root, ".git")
  });
  const config = makeConfig();
  const checkpoints = buildManualCheckpoints({ config, environment });
  const progress = createSetupProgress({
    config,
    draftConfig: config,
    checkpoints,
    now: NOW
  });
  const parsed = parseSetupProgress(JSON.stringify(progress));
  assert.deepEqual(parsed.config, config);
  assert.deepEqual(parsed.draftConfig, config);
  assert.equal(parsed.checkpoints["commit-config"].status, "pending");

  const statePath = await saveSetupProgress({ environment, progress });
  assert.equal(statePath, setupProgressPath(environment));
  assert.deepEqual(await loadSetupProgress({ environment }), parsed);
  assert.deepEqual(await readdir(path.dirname(statePath)), ["setup-maintainer-state.json"]);
  await clearSetupProgress({ environment });
  assert.equal(await loadSetupProgress({ environment }), null);
});

test("parseSetupProgress rejects corrupt saved state", () => {
  const config = makeConfig();
  const checkpoints = buildManualCheckpoints({
    config,
    environment: makeEnvironment()
  });
  const progress = createSetupProgress({ config, checkpoints, now: NOW });
  const cases = [
    "not json",
    JSON.stringify({ ...progress, version: 99 }),
    JSON.stringify({ ...progress, configFingerprint: "0".repeat(64) }),
    JSON.stringify({
      ...progress,
      checkpoints: {
        "commit-config": {
          status: "done",
          detail: null,
          updatedAt: progress.updatedAt
        }
      }
    }),
    JSON.stringify({ ...progress, createdAt: "never" }),
    JSON.stringify({ ...progress, config: { version: 1, targets: {} } })
  ];
  for (const text of cases) {
    assert.throws(() => parseSetupProgress(text), SetupProgressError);
  }
});

test("reconcileSetupProgress preserves same-config progress and resets changed config", () => {
  const config = makeConfig();
  const checkpoints = buildManualCheckpoints({
    config,
    environment: makeEnvironment()
  });
  const base = createSetupProgress({
    config,
    draftConfig: config,
    checkpoints,
    now: NOW
  });
  const prior = {
    ...base,
    checkpoints: {
      ...base.checkpoints,
      "netlify-site": {
        status: "complete",
        detail: "Verified.",
        updatedAt: base.updatedAt
      },
      obsolete: {
        status: "complete",
        detail: "Old.",
        updatedAt: base.updatedAt
      }
    }
  };
  const same = reconcileSetupProgress(prior, {
    config,
    checkpoints,
    now: NOW
  });
  assert.equal(same.checkpoints["netlify-site"].status, "complete");
  assert.equal(same.checkpoints.obsolete, undefined);
  assert.deepEqual(same.draftConfig, config);

  const changedConfig = makeConfig({
    netlify: {
      branch: "netlify-deployment",
      urls: ["https://other.netlify.app/"]
    }
  });
  const changed = reconcileSetupProgress(prior, {
    config: changedConfig,
    checkpoints,
    now: NOW
  });
  assert.equal(changed.checkpoints["netlify-site"].status, "pending");
  assert.deepEqual(changed.draftConfig, config);
});

test("runManualCheckpoints auto-completes checkpoints that already verify", async () => {
  const config = makeConfig({ netlify: undefined, render: undefined });
  const checkpoints = buildManualCheckpoints({
    config,
    environment: makeEnvironment()
  });
  const ask = scriptedAsk([]);
  const saves = [];
  let output = "";
  const result = await runManualCheckpoints({
    checkpoints,
    progress: progressFor(config, checkpoints),
    ask: ask.ask,
    write: (chunk) => {
      output += chunk;
    },
    verify: async (checkpoint) => ({
      status: "pass",
      detail: `${checkpoint.id} verified.`
    }),
    save: async (progress) => saves.push(progress),
    now: NOW
  });
  assert.equal(result.outcome, "complete");
  assert.equal(result.summary.complete, 2);
  assert.equal(ask.questions.length, 0);
  assert.equal(saves.length, 2);
  assert.match(output, /\[ok\] commit-config verified\./);
});

test("runManualCheckpoints waits, rejects bad input, and rechecks", async () => {
  const config = makeConfig({ gh: undefined, netlify: undefined });
  const checkpoints = buildManualCheckpoints({
    config,
    environment: makeEnvironment()
  });
  const ask = scriptedAsk(["bogus", ""]);
  let renderChecks = 0;
  let output = "";
  const result = await runManualCheckpoints({
    checkpoints,
    progress: progressFor(config, checkpoints),
    ask: ask.ask,
    write: (chunk) => {
      output += chunk;
    },
    verify: async (checkpoint) => {
      if (checkpoint.id === "render-service") {
        renderChecks += 1;
        return renderChecks === 1
          ? { status: "fail", detail: "URL returned HTTP 404." }
          : { status: "pass", detail: "Render URL is reachable." };
      }
      return { status: "pass", detail: "Config is committed." };
    },
    save: async () => {},
    now: NOW
  });
  assert.equal(result.outcome, "complete");
  assert.equal(renderChecks, 2);
  assert.equal(ask.questions.length, 2);
  assert.match(output, /Not verified yet: URL returned HTTP 404\./);
  assert.match(output, /Enter r, s, e, or q\./);
});

test("runManualCheckpoints supports inconclusive mark-done and prior completion", async () => {
  const config = makeConfig({ gh: undefined, render: undefined });
  const checkpoints = buildManualCheckpoints({
    config,
    environment: makeEnvironment()
  });
  const ask = scriptedAsk(["d"]);
  const result = await runManualCheckpoints({
    checkpoints,
    progress: progressFor(config, checkpoints),
    ask: ask.ask,
    write: () => {},
    verify: async (checkpoint) =>
      checkpoint.id === "netlify-site"
        ? {
            status: "inconclusive",
            detail: "URL is reachable; production branch cannot be proven."
          }
        : { status: "pass", detail: "Config is committed." },
    save: async () => {},
    now: NOW
  });
  assert.equal(result.summary.complete, 2);
  assert.match(
    result.progress.checkpoints["netlify-site"].detail,
    /Marked done after an inconclusive recheck/
  );

  const prior = progressFor(config, checkpoints);
  const completedPrior = {
    ...prior,
    checkpoints: {
      ...prior.checkpoints,
      "netlify-site": {
        status: "complete",
        detail: "Marked done earlier.",
        updatedAt: prior.updatedAt
      }
    }
  };
  const resumedAsk = scriptedAsk([]);
  const resumed = await runManualCheckpoints({
    checkpoints,
    progress: completedPrior,
    ask: resumedAsk.ask,
    write: () => {},
    verify: async (checkpoint) =>
      checkpoint.id === "netlify-site"
        ? { status: "inconclusive", detail: "Still cannot prove branch." }
        : { status: "pass", detail: "Config is committed." },
    save: async () => {},
    now: NOW
  });
  assert.equal(resumed.summary.complete, 2);
  assert.equal(resumedAsk.questions.length, 0);
});

test("runManualCheckpoints reopens failed completion and supports skip, quit, edit, and EOF", async () => {
  const config = makeConfig({ gh: undefined, render: undefined });
  const checkpoints = buildManualCheckpoints({
    config,
    environment: makeEnvironment()
  });
  const base = progressFor(config, checkpoints);
  const completed = {
    ...base,
    checkpoints: {
      ...base.checkpoints,
      "netlify-site": {
        status: "complete",
        detail: "Was verified.",
        updatedAt: base.updatedAt
      }
    }
  };
  const failVerify = async (checkpoint) =>
    checkpoint.id === "netlify-site"
      ? { status: "fail", detail: "URL returned HTTP 404." }
      : { status: "pass", detail: "Config is committed." };

  const skipped = await runManualCheckpoints({
    checkpoints,
    progress: completed,
    ask: scriptedAsk(["s"]).ask,
    write: () => {},
    verify: failVerify,
    save: async () => {},
    now: NOW
  });
  assert.equal(skipped.outcome, "complete");
  assert.equal(skipped.summary.skipped, 1);
  assert.equal(skipped.progress.checkpoints["netlify-site"].status, "skipped");

  for (const [answers, outcome, reason] of [
    [["q"], "paused", "quit"],
    [["e"], "edit", "edit-config"],
    [[], "paused", "input-ended"]
  ]) {
    const result = await runManualCheckpoints({
      checkpoints,
      progress: skipped.progress,
      ask: scriptedAsk(answers).ask,
      write: () => {},
      verify: failVerify,
      save: async () => {},
      now: NOW
    });
    assert.equal(result.outcome, outcome);
    assert.equal(result.reason, reason);
    assert.equal(result.summary.pending, 1);
  }
});

test("runManualCheckpoints treats verifier errors and invalid results as failures", async () => {
  const config = makeConfig({ gh: undefined, netlify: undefined });
  const checkpoints = buildManualCheckpoints({
    config,
    environment: makeEnvironment()
  });
  let renderChecks = 0;
  const result = await runManualCheckpoints({
    checkpoints,
    progress: progressFor(config, checkpoints),
    ask: scriptedAsk(["r", "s"]).ask,
    write: () => {},
    verify: async (checkpoint) => {
      if (checkpoint.id !== "render-service") {
        return { status: "pass", detail: "Config is committed." };
      }
      renderChecks += 1;
      if (renderChecks === 1) {
        throw new Error("network unavailable");
      }
      return { status: "maybe", detail: "Unknown." };
    },
    save: async () => {},
    now: NOW
  });
  assert.equal(result.summary.skipped, 1);
  assert.match(result.progress.checkpoints["render-service"].detail, /invalid result/);
  await assert.rejects(
    runManualCheckpoints({ checkpoints, progress: baseProgress(config, checkpoints) }),
    TypeError
  );
});

function baseProgress(config, checkpoints) {
  return progressFor(config, checkpoints);
}
