import assert from "node:assert/strict";
import test from "node:test";

import { fetchSmokeMarker, runDeployStage } from "./deploy-stage.mjs";
import { POLICY } from "./policy.mjs";

const SOURCE_SHA = "a".repeat(40);
const GH_SHA = "b".repeat(40);
const NETLIFY_SHA = "c".repeat(40);
const RENDER_SHA = "d".repeat(40);
const STALE_SHA = "e".repeat(40);
const RESUME =
  "npm run release:feature -- --deployment-branches main=main,gh=pages-live,netlify=site-live,render=app-live";

function testPolicy(overrides = {}) {
  const policy = structuredClone(POLICY);
  policy.waitsMs.workflowDiscovery = 100;
  policy.waitsMs.deployStatus = 1000;
  policy.waitsMs.smoke = 1000;
  policy.pollingMs.initial = 10;
  policy.pollingMs.maximum = 20;
  policy.pollingMs.heartbeat = 15;
  policy.maxRedirects = 2;
  Object.assign(policy.waitsMs, overrides.waitsMs ?? {});
  Object.assign(policy.pollingMs, overrides.pollingMs ?? {});
  if (overrides.maxRedirects !== undefined) {
    policy.maxRedirects = overrides.maxRedirects;
  }
  return policy;
}

function fakeClock() {
  let current = 0;
  const sleeps = [];
  return {
    now: () => current,
    sleep: async (milliseconds) => {
      sleeps.push(milliseconds);
      current += milliseconds;
    },
    sleeps,
    get current() {
      return current;
    }
  };
}

function plan(targets) {
  return {
    repository: { slug: "example/renamed-fork" },
    source: { branch: "feature/deploy-stage", sha: SOURCE_SHA },
    tag: "feature/deploy-stage-1",
    lockRef: POLICY.lockRef,
    targets
  };
}

function target(role, branch, provider, urls, deployWorkflow = null) {
  return { role, branch, provider, urls, deployWorkflow };
}

function merged(role, targetSha) {
  return { role, targetSha };
}

function response({ status = 200, body = "", headers = {} } = {}) {
  const normalized = new Map(
    Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value])
  );
  return {
    status,
    headers: {
      get(name) {
        return normalized.get(name.toLowerCase()) ?? null;
      }
    },
    body: {
      cancel: async () => {}
    },
    text: async () => body
  };
}

function markerResponse(commit) {
  return response({
    body: `${JSON.stringify({ version: 1, commit })}\n`,
    headers: { "content-type": "application/json" }
  });
}

function workflowRun(overrides = {}) {
  return {
    databaseId: 42,
    workflowName: "Deploy",
    headBranch: "pages-live",
    headSha: GH_SHA,
    event: "push",
    status: "in_progress",
    conclusion: null,
    url: "https://example.com/runs/42",
    createdAt: "2026-12-27T00:00:00Z",
    attempt: 1,
    jobs: [],
    ...overrides
  };
}

function fakeGh({ list = [workflowRun()], views = [workflowRun()] } = {}) {
  const calls = [];
  const viewQueue = [...views];
  const run = async (command, args) => {
    calls.push([command, ...args]);
    if (args[0] === "run" && args[1] === "list") {
      return { code: 0, stdout: JSON.stringify(list), stderr: "" };
    }
    if (args[0] === "run" && args[1] === "view") {
      const view = viewQueue.length > 1 ? viewQueue.shift() : viewQueue[0];
      return { code: 0, stdout: JSON.stringify(view), stderr: "" };
    }
    if (args[0] === "run" && args[1] === "rerun") {
      return { code: 0, stdout: "", stderr: "" };
    }
    throw new Error(`unexpected command: ${command} ${args.join(" ")}`);
  };
  return { run, calls };
}

test("fetchSmokeMarker follows bounded HTTPS redirects with cache busting", async () => {
  const calls = [];
  const result = await fetchSmokeMarker({
    url: "https://example.com/app/",
    expectedSha: GH_SHA,
    policy: testPolicy(),
    now: () => 123456,
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      if (calls.length === 1) {
        return response({
          status: 302,
          headers: { location: "https://example.com/app/version.json" }
        });
      }
      return markerResponse(GH_SHA);
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.commit, GH_SHA);
  assert.equal(result.redirects, 1);
  assert.match(calls[0].url, /\/app\/version\.json\?/);
  assert.match(calls[0].url, new RegExp(`release=${GH_SHA}`));
  assert.match(calls[0].url, /t=123456/);
  assert.equal(calls[0].init.method, "GET");
  assert.equal(calls[0].init.redirect, "manual");
  assert.equal(calls[0].init.headers["cache-control"], "no-cache");
  assert.equal(calls[0].init.headers.accept, "application/json");
  assert.ok(calls[0].init.signal instanceof AbortSignal);
});

test("fetchSmokeMarker reports redirect, HTTP, and marker failures", async () => {
  const policy = testPolicy({ maxRedirects: 1 });

  const nonHttps = await fetchSmokeMarker({
    url: "https://example.com/",
    expectedSha: GH_SHA,
    policy,
    fetchImpl: async () =>
      response({ status: 302, headers: { location: "http://example.com/version.json" } })
  });
  assert.equal(nonHttps.ok, false);
  assert.equal(nonHttps.errorCode, "SMOKE_REDIRECT_NOT_HTTPS");

  let redirectCalls = 0;
  const tooMany = await fetchSmokeMarker({
    url: "https://example.com/",
    expectedSha: GH_SHA,
    policy,
    fetchImpl: async () => {
      redirectCalls += 1;
      return response({
        status: 302,
        headers: {
          location: `https://example.com/version.json?n=${redirectCalls}`
        }
      });
    }
  });
  assert.equal(tooMany.errorCode, "SMOKE_TOO_MANY_REDIRECTS");
  assert.equal(tooMany.redirects, 1);

  const http = await fetchSmokeMarker({
    url: "https://example.com/",
    expectedSha: GH_SHA,
    policy,
    fetchImpl: async () => response({ status: 503, body: "unavailable" })
  });
  assert.equal(http.errorCode, "SMOKE_HTTP_STATUS");
  assert.match(http.message, /503/);

  const invalidJson = await fetchSmokeMarker({
    url: "https://example.com/",
    expectedSha: GH_SHA,
    policy,
    fetchImpl: async () =>
      response({ body: "<html>fallback</html>", headers: { "content-type": "text/html" } })
  });
  assert.equal(invalidJson.errorCode, "SMOKE_MARKER_INVALID_JSON");

  const stale = await fetchSmokeMarker({
    url: "https://example.com/",
    expectedSha: GH_SHA,
    policy,
    fetchImpl: async () => markerResponse(STALE_SHA)
  });
  assert.equal(stale.errorCode, "SMOKE_MARKER_STALE");
  assert.equal(stale.commit, STALE_SHA);
});

test("runDeployStage waits workflow, reruns failed jobs, and checks every URL", async () => {
  const clock = fakeClock();
  const events = [];
  const gh = fakeGh({
    views: [
      workflowRun({
        status: "completed",
        conclusion: "failure",
        jobs: [{ name: "deploy", status: "completed", conclusion: "failure" }]
      }),
      workflowRun({ status: "in_progress", attempt: 2 }),
      workflowRun({ status: "completed", conclusion: "success", attempt: 2 })
    ]
  });
  const fetched = [];
  const result = await runDeployStage({
    run: gh.run,
    cwd: "/repo",
    plan: plan([
      target("main", "main", null, []),
      target(
        "gh",
        "pages-live",
        "github-pages",
        ["https://pages.example.com/fork/"],
        "deploy-pages.yml"
      ),
      target("netlify", "site-live", "netlify", [
        "https://site.example.net/",
        "https://site.example.net/preview/"
      ]),
      target("render", "app-live", "render", ["https://app.example.org/"])
    ]),
    targets: [
      merged("gh", GH_SHA),
      merged("netlify", NETLIFY_SHA),
      merged("render", RENDER_SHA)
    ],
    policy: testPolicy(),
    now: clock.now,
    sleep: clock.sleep,
    emit: (event) => events.push(event),
    resumeCommand: RESUME,
    stateChanged: ["release tag created"],
    fetchImpl: async (url) => {
      fetched.push(url);
      const parsed = new URL(url);
      if (parsed.hostname === "pages.example.com") {
        return markerResponse(GH_SHA);
      }
      if (parsed.hostname === "site.example.net") {
        return markerResponse(NETLIFY_SHA);
      }
      if (parsed.hostname === "app.example.org") {
        return markerResponse(RENDER_SHA);
      }
      throw new Error(`unexpected fetch ${url}`);
    }
  });

  assert.equal(result.smoke.length, 4);
  assert.deepEqual(result.smokeUrls, [
    "https://pages.example.com/fork/",
    "https://site.example.net/",
    "https://site.example.net/preview/",
    "https://app.example.org/"
  ]);
  assert.equal(fetched.length, 4);
  assert.equal(result.deployments.length, 3);
  assert.equal(result.deployments[0].workflowRun.id, 42);
  assert.equal(result.deployments[1].workflowRun, null);
  assert.equal(result.deployments[2].smoke[0].commit, RENDER_SHA);
  assert.deepEqual(result.stateChanged, [
    "release tag created",
    "failed deploy workflow jobs rerun for gh run 42"
  ]);
  assert.ok(
    gh.calls.some(
      (call) =>
        call.join(" ") ===
        "gh run rerun 42 --repo example/renamed-fork --failed"
    )
  );
  assert.ok(
    gh.calls.some(
      (call) =>
        call.includes("--workflow") &&
        call.includes("deploy-pages.yml") &&
        call.includes("--commit") &&
        call.includes(GH_SHA)
    )
  );
  assert.equal(
    events.filter((event) => event.type === "deploy:manual-provider").length,
    2
  );
  assert.equal(
    events.filter((event) => event.type === "deploy:smoke-passed").length,
    4
  );
  assert.equal(events.at(-1).type, "deploy:success");
});

test("runDeployStage gives manual deploy instructions for stale providers", async () => {
  const clock = fakeClock();
  await assert.rejects(
    runDeployStage({
      plan: plan([
        target("netlify", "site-live", "netlify", ["https://site.example.net/"]),
        target("render", "app-live", "render", ["https://app.example.org/"])
      ]),
      targets: [merged("netlify", NETLIFY_SHA), merged("render", RENDER_SHA)],
      policy: testPolicy({ waitsMs: { smoke: 25 } }),
      now: clock.now,
      sleep: clock.sleep,
      resumeCommand: RESUME,
      stateChanged: ["sync pull requests merged"],
      fetchImpl: async () => markerResponse(STALE_SHA)
    }),
    (error) => {
      assert.equal(error.stage, "deploy");
      assert.equal(error.code, "DEPLOY_SMOKE_STALE");
      assert.equal(error.exitCode, POLICY.exitCodes.deploy);
      assert.deepEqual(error.evidence.pendingUrls, [
        "https://site.example.net/",
        "https://app.example.org/"
      ]);
      const instructions = error.instructions.join("\n");
      assert.match(instructions, /production branch is site-live/);
      assert.match(instructions, /Clear cache and deploy site/);
      assert.match(instructions, /deploy branch is app-live/);
      assert.match(instructions, /Manual Deploy/);
      assert.match(instructions, /Deploy latest commit/);
      assert.match(instructions, new RegExp(RESUME.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
      assert.match(instructions, /release lock remains held/);
      assert.deepEqual(error.stateChanged, ["sync pull requests merged"]);
      return true;
    }
  );
});

test("runDeployStage fails when deploy workflow does not appear", async () => {
  const clock = fakeClock();
  const gh = fakeGh({ list: [] });
  let fetchCalls = 0;
  await assert.rejects(
    runDeployStage({
      run: gh.run,
      plan: plan([
        target(
          "gh",
          "pages-live",
          "github-pages",
          ["https://pages.example.com/fork/"],
          "deploy-pages.yml"
        )
      ]),
      targets: [merged("gh", GH_SHA)],
      policy: testPolicy({ waitsMs: { workflowDiscovery: 25 } }),
      now: clock.now,
      sleep: clock.sleep,
      resumeCommand: RESUME,
      fetchImpl: async () => {
        fetchCalls += 1;
        return markerResponse(GH_SHA);
      }
    }),
    (error) => {
      assert.equal(error.code, "DEPLOY_WORKFLOW_NOT_FOUND");
      assert.equal(error.evidence.workflow, "deploy-pages.yml");
      assert.equal(error.evidence.expectedSha, GH_SHA);
      const instructions = error.instructions.join("\n");
      assert.match(instructions, /Pages Source is set to Actions/);
      assert.match(instructions, /triggers on pushes to branch pages-live/);
      assert.match(instructions, /approval-blocked/);
      return true;
    }
  );
  assert.equal(fetchCalls, 0);
});

test("runDeployStage fails on deploy workflow identity mismatch", async () => {
  const clock = fakeClock();
  const gh = fakeGh({
    views: [workflowRun({ headSha: STALE_SHA, status: "completed", conclusion: "success" })]
  });
  await assert.rejects(
    runDeployStage({
      run: gh.run,
      plan: plan([
        target(
          "gh",
          "pages-live",
          "github-pages",
          ["https://pages.example.com/fork/"],
          "deploy-pages.yml"
        )
      ]),
      targets: [merged("gh", GH_SHA)],
      policy: testPolicy(),
      now: clock.now,
      sleep: clock.sleep,
      fetchImpl: async () => markerResponse(GH_SHA)
    }),
    (error) => {
      assert.equal(error.code, "DEPLOY_WORKFLOW_IDENTITY_MISMATCH");
      assert.equal(error.evidence.runId, 42);
      return true;
    }
  );
});

test("runDeployStage requires merged target SHA before fetching", async () => {
  let fetchCalls = 0;
  await assert.rejects(
    runDeployStage({
      plan: plan([
        target("render", "app-live", "render", ["https://app.example.org/"])
      ]),
      targets: [],
      policy: testPolicy(),
      fetchImpl: async () => {
        fetchCalls += 1;
        return markerResponse(RENDER_SHA);
      }
    }),
    (error) => {
      assert.equal(error.code, "DEPLOY_TARGET_SHA_MISSING");
      assert.equal(error.evidence.role, "render");
      return true;
    }
  );
  assert.equal(fetchCalls, 0);
});

test("runDeployStage distinguishes smoke transport failure from stale marker", async () => {
  const clock = fakeClock();
  await assert.rejects(
    runDeployStage({
      plan: plan([
        target("render", "app-live", "render", ["https://app.example.org/"])
      ]),
      targets: [merged("render", RENDER_SHA)],
      policy: testPolicy({ waitsMs: { smoke: 1 } }),
      now: clock.now,
      sleep: clock.sleep,
      fetchImpl: async () => response({ status: 503, body: "unavailable" })
    }),
    (error) => {
      assert.equal(error.code, "DEPLOY_SMOKE_FAILED");
      assert.match(error.evidence.observed.join("\n"), /SMOKE_HTTP_STATUS/);
      assert.match(error.instructions.join("\n"), /Manual Deploy/);
      return true;
    }
  );
});
