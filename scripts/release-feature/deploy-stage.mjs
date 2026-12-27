import { branchNameError, deployWorkflowError, normalizeSmokeUrl } from "./config.mjs";
import { ReleaseFailure } from "./output.mjs";
import { POLICY, assertPolicy } from "./policy.mjs";

const RUN_FIELDS = [
  "databaseId",
  "workflowName",
  "headBranch",
  "headSha",
  "event",
  "status",
  "conclusion",
  "url",
  "createdAt",
  "attempt"
].join(",");
const RUN_VIEW_FIELDS = `${RUN_FIELDS},jobs`;
const SHA_PATTERN = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;
const REPOSITORY_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const DEFAULT_REQUEST_TIMEOUT_MS = 15 * 1000;

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function defaultSleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function normalizeSha(value, label) {
  if (typeof value !== "string" || !SHA_PATTERN.test(value)) {
    throw new TypeError(`${label} must be a full commit SHA.`);
  }
  return value.toLowerCase();
}

function failure(context, message, options = {}) {
  const instructions = [...(options.instructions ?? [])];
  if (context.resumeCommand) {
    instructions.push(`Rerun the same release command: ${context.resumeCommand}`);
  }
  instructions.push(
    `The release lock remains held at ${context.lockRef}; unlock only after inspecting the evidence if the release is being abandoned.`
  );
  return new ReleaseFailure({
    stage: "deploy",
    message,
    code: options.code ?? "DEPLOY_FAILED",
    instructions,
    evidence: {
      repository: context.repository,
      tag: context.tag,
      sourceSha: context.sourceSha,
      lockRef: context.lockRef,
      ...(options.evidence ?? {})
    },
    stateChanged: [...context.stateChanged],
    cause: options.cause
  });
}

function validateContext(options) {
  const policy = options.policy ?? POLICY;
  assertPolicy(policy);
  const plan = options.plan;
  if (!isRecord(plan) || !isRecord(plan.repository) || !isRecord(plan.source)) {
    throw new TypeError("Deploy stage requires a release plan.");
  }
  const repository = plan.repository.slug;
  if (typeof repository !== "string" || !REPOSITORY_PATTERN.test(repository)) {
    throw new TypeError("Release plan repository slug is invalid.");
  }
  const tagError = branchNameError(plan.tag, policy);
  if (tagError !== null) {
    throw new TypeError(`Release plan tag is invalid: ${tagError}`);
  }
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? defaultSleep;
  const emit = options.emit ?? (() => {});
  const fetchImpl = options.fetchImpl ?? options.fetch ?? globalThis.fetch;
  if (typeof now !== "function" || typeof sleep !== "function") {
    throw new TypeError("Deploy stage requires now and sleep functions.");
  }
  if (typeof emit !== "function") {
    throw new TypeError("Deploy stage emit must be a function.");
  }
  if (typeof fetchImpl !== "function") {
    throw new TypeError("Deploy stage requires a fetch function.");
  }
  const requestTimeoutMs =
    options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  if (!Number.isFinite(requestTimeoutMs) || requestTimeoutMs <= 0) {
    throw new TypeError("Deploy stage requestTimeoutMs must be positive.");
  }
  if (!Array.isArray(plan.targets)) {
    throw new TypeError("Release plan targets must be an array.");
  }
  if (options.targets !== undefined && !Array.isArray(options.targets)) {
    throw new TypeError("Deploy stage merged targets must be an array.");
  }
  if (
    options.stateChanged !== undefined &&
    !Array.isArray(options.stateChanged)
  ) {
    throw new TypeError("Deploy stage stateChanged must be an array.");
  }

  const context = {
    policy,
    run: options.run,
    cwd: options.cwd,
    repository,
    tag: plan.tag,
    sourceSha: normalizeSha(plan.source.sha, "Release plan source SHA"),
    lockRef: plan.lockRef ?? policy.lockRef,
    resumeCommand: options.resumeCommand ?? null,
    now,
    sleep,
    emit,
    fetchImpl,
    requestTimeoutMs,
    stateChanged: [...(options.stateChanged ?? [])],
    targets: []
  };

  const mergedByRole = new Map(
    (options.targets ?? [])
      .filter((target) => isRecord(target) && typeof target.role === "string")
      .map((target) => [target.role, target])
  );

  context.targets = plan.targets
    .filter((target) => isRecord(target) && target.provider !== null)
    .map((target) => {
      if (typeof target.role !== "string" || target.role === "") {
        throw new TypeError("Deployment target role is invalid.");
      }
      const branchError = branchNameError(target.branch, policy);
      if (branchError !== null) {
        throw new TypeError(
          `Deployment target ${target.role} branch is invalid: ${branchError}`
        );
      }
      const deployWorkflow = target.deployWorkflow ?? null;
      if (deployWorkflow !== null) {
        const workflowError = deployWorkflowError(deployWorkflow);
        if (workflowError !== null) {
          throw new TypeError(
            `Deployment target ${target.role} deployWorkflow ${workflowError}`
          );
        }
        if (typeof context.run !== "function") {
          throw new TypeError(
            "Deploy stage requires a command runner for deploy workflows."
          );
        }
      }
      if (!Array.isArray(target.urls) || target.urls.length === 0) {
        throw failure(
          context,
          `Deployment target ${target.role} has no smoke URLs.`,
          {
            code: "DEPLOY_SMOKE_URL_MISSING",
            instructions: [
              "Fix the target urls in .github/deployment-targets.json.",
              "Commit the config fix on the source branch, then rerun."
            ],
            evidence: { role: target.role, branch: target.branch }
          }
        );
      }
      let urls;
      try {
        urls = target.urls.map((url) => normalizeSmokeUrl(url));
      } catch (cause) {
        throw failure(
          context,
          `Deployment target ${target.role} has an invalid smoke URL.`,
          {
            code: "DEPLOY_SMOKE_URL_INVALID",
            instructions: [
              "Fix the target urls in .github/deployment-targets.json.",
              "Commit the config fix on the source branch, then rerun."
            ],
            evidence: { role: target.role, branch: target.branch },
            cause
          }
        );
      }
      const merged = mergedByRole.get(target.role);
      const expectedShaValue =
        merged?.targetSha ?? merged?.targetState?.commitSha ?? null;
      if (
        typeof expectedShaValue !== "string" ||
        !SHA_PATTERN.test(expectedShaValue)
      ) {
        throw failure(
          context,
          `Deployment target ${target.role} merged target SHA is missing.`,
          {
            code: "DEPLOY_TARGET_SHA_MISSING",
            instructions: [
              "Rerun the same release command so the sync stage can verify the target branch head.",
              "Do not recreate the release tag or force-push deployment branches."
            ],
            evidence: { role: target.role, branch: target.branch }
          }
        );
      }
      return Object.freeze({
        role: target.role,
        branch: target.branch,
        provider: target.provider,
        urls: Object.freeze(urls),
        deployWorkflow,
        expectedSha: expectedShaValue.toLowerCase()
      });
    });

  if (context.targets.length === 0) {
    throw failure(context, "Release plan has no deployment targets.", {
      code: "DEPLOY_TARGETS_MISSING",
      instructions: [
        "Fix .github/deployment-targets.json so at least one deployment target is configured.",
        "Commit the config fix on the source branch, then rerun."
      ]
    });
  }
  return context;
}

function emit(context, type, message, evidence = {}) {
  context.emit({
    stage: "deploy",
    type,
    message,
    evidence: {
      repository: context.repository,
      tag: context.tag,
      sourceSha: context.sourceSha,
      ...evidence
    }
  });
}

async function gh(context, target, args, action) {
  try {
    return await context.run("gh", args, { cwd: context.cwd });
  } catch (cause) {
    throw failure(context, `Could not ${action}.`, {
      code: "DEPLOY_WORKFLOW_COMMAND_FAILED",
      instructions: [
        "Check that gh is authenticated for the repository and that Actions is enabled.",
        "Check repository permissions for workflow runs.",
        "Do not recreate the release tag."
      ],
      evidence: {
        role: target.role,
        branch: target.branch,
        workflow: target.deployWorkflow,
        action,
        command: `gh ${args.join(" ")}`
      },
      cause
    });
  }
}

function parseJson(context, target, result, action) {
  try {
    return JSON.parse(result.stdout);
  } catch (cause) {
    throw failure(
      context,
      `Could not parse gh output while trying to ${action}.`,
      {
        code: "DEPLOY_WORKFLOW_OUTPUT_INVALID",
        instructions: [
          "Run the same gh command manually and inspect its JSON output.",
          "Do not recreate the release tag."
        ],
        evidence: {
          role: target.role,
          branch: target.branch,
          workflow: target.deployWorkflow,
          action
        },
        cause
      }
    );
  }
}

function normalizeRun(context, target, value) {
  if (!isRecord(value)) {
    throw failure(context, "Deploy workflow run output was not an object.", {
      code: "DEPLOY_WORKFLOW_OUTPUT_INVALID",
      instructions: ["Inspect the workflow run manually, then rerun."],
      evidence: { role: target.role, branch: target.branch }
    });
  }
  const id = value.databaseId;
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw failure(
      context,
      "Deploy workflow run did not include a valid run id.",
      {
        code: "DEPLOY_WORKFLOW_OUTPUT_INVALID",
        instructions: ["Inspect the workflow run manually, then rerun."],
        evidence: {
          role: target.role,
          branch: target.branch,
          runId: String(id)
        }
      }
    );
  }
  return Object.freeze({
    id,
    workflowName: value.workflowName ?? null,
    headBranch: value.headBranch ?? null,
    headSha:
      typeof value.headSha === "string" ? value.headSha.toLowerCase() : null,
    event: value.event ?? null,
    status: value.status ?? null,
    conclusion: value.conclusion ?? null,
    url: value.url ?? null,
    createdAt: value.createdAt ?? null,
    attempt: value.attempt ?? null,
    jobs: Array.isArray(value.jobs) ? value.jobs : []
  });
}

function failedJobNames(run) {
  return run.jobs
    .filter(
      (job) =>
        isRecord(job) &&
        job.status === "completed" &&
        !["success", "skipped", "neutral"].includes(job.conclusion)
    )
    .map((job) => `${job.name ?? "unnamed job"} (${job.conclusion ?? "unknown"})`);
}

function runEvidence(target, run) {
  return {
    role: target.role,
    branch: target.branch,
    workflow: target.deployWorkflow,
    expectedSha: target.expectedSha,
    runId: run.id,
    runUrl: run.url,
    runStatus: run.status,
    runConclusion: run.conclusion,
    runAttempt: run.attempt,
    failedJobs: failedJobNames(run)
  };
}

async function listDeployRuns(context, target) {
  const result = await gh(
    context,
    target,
    [
      "run",
      "list",
      "--repo",
      context.repository,
      "--workflow",
      target.deployWorkflow,
      "--branch",
      target.branch,
      "--commit",
      target.expectedSha,
      "--limit",
      "20",
      "--json",
      RUN_FIELDS
    ],
    `list deploy workflow runs for ${target.role}`
  );
  const parsed = parseJson(
    context,
    target,
    result,
    `list deploy workflow runs for ${target.role}`
  );
  if (!Array.isArray(parsed)) {
    throw failure(context, "Deploy workflow run list was not an array.", {
      code: "DEPLOY_WORKFLOW_OUTPUT_INVALID",
      instructions: ["Inspect workflow runs manually, then rerun."],
      evidence: { role: target.role, branch: target.branch }
    });
  }
  return parsed
    .map((entry) => normalizeRun(context, target, entry))
    .filter(
      (run) =>
        run.headBranch === target.branch &&
        run.headSha === target.expectedSha &&
        ["push", "workflow_dispatch", "dynamic"].includes(run.event)
    )
    .sort((left, right) => right.id - left.id);
}

async function viewDeployRun(context, target, runId) {
  const result = await gh(
    context,
    target,
    [
      "run",
      "view",
      String(runId),
      "--repo",
      context.repository,
      "--json",
      RUN_VIEW_FIELDS
    ],
    `view deploy workflow run for ${target.role}`
  );
  return normalizeRun(
    context,
    target,
    parseJson(context, target, result, `view deploy workflow run for ${target.role}`)
  );
}

async function poll(context, options) {
  let delay = context.policy.pollingMs.initial;
  let lastHeartbeat = context.now();
  while (true) {
    const result = await options.check();
    if (result.done) {
      return result.value;
    }
    const current = context.now();
    if (current >= options.deadline) {
      throw options.timeout();
    }
    if (current - lastHeartbeat >= context.policy.pollingMs.heartbeat) {
      lastHeartbeat = current;
      emit(context, options.heartbeatType, options.heartbeatMessage(), {
        elapsedMs: current - options.startedAt,
        ...(options.heartbeatEvidence?.() ?? {})
      });
    }
    await context.sleep(Math.min(delay, options.deadline - current));
    delay = Math.min(context.policy.pollingMs.maximum, delay * 2);
  }
}

function deployWorkflowInstructions(target) {
  const instructions = [
    `Confirm workflow ${target.deployWorkflow} triggers on pushes to branch ${target.branch}, or dispatch it manually on that branch if it supports workflow_dispatch.`,
    "Check for queued, waiting, or approval-blocked jobs and approve manually if needed; the orchestrator will not bypass approval.",
    "Do not recreate the release tag or force-push deployment branches."
  ];
  if (target.role === "gh") {
    instructions.unshift(
      "Confirm Pages Source is set to Actions and the deploy workflow exists on the deployment branch."
    );
  }
  return instructions;
}

async function waitForDeployWorkflow(context, target, overallDeadline) {
  const startedAt = context.now();
  const discoveryDeadline = Math.min(
    overallDeadline,
    startedAt + context.policy.waitsMs.workflowDiscovery
  );
  emit(
    context,
    "deploy:workflow-discovering",
    `Looking for deploy workflow ${target.deployWorkflow} for ${target.role} on ${target.branch}.`,
    { role: target.role, branch: target.branch, expectedSha: target.expectedSha }
  );
  const discovered = await poll(context, {
    startedAt,
    deadline: discoveryDeadline,
    heartbeatType: "deploy:workflow-discovering",
    heartbeatMessage: () =>
      `Still looking for deploy workflow ${target.deployWorkflow} for ${target.role}.`,
    heartbeatEvidence: () => ({ role: target.role, branch: target.branch }),
    check: async () => {
      const runs = await listDeployRuns(context, target);
      return runs.length > 0
        ? { done: true, value: runs[0] }
        : { done: false };
    },
    timeout: () =>
      failure(
        context,
        `Deploy workflow ${target.deployWorkflow} for ${target.role} did not appear for ${target.expectedSha}.`,
        {
          code: "DEPLOY_WORKFLOW_NOT_FOUND",
          instructions: deployWorkflowInstructions(target),
          evidence: {
            role: target.role,
            branch: target.branch,
            workflow: target.deployWorkflow,
            expectedSha: target.expectedSha
          }
        }
      )
  });
  emit(
    context,
    "deploy:workflow-found",
    `Found deploy workflow run ${discovered.id} for ${target.role}.`,
    runEvidence(target, discovered)
  );

  let latest = discovered;
  let rerunAttempted = false;
  const run = await poll(context, {
    startedAt,
    deadline: overallDeadline,
    heartbeatType: "deploy:workflow-waiting",
    heartbeatMessage: () =>
      `Waiting for deploy workflow run ${latest.id} for ${target.role}: ${latest.status ?? "unknown"}.`,
    heartbeatEvidence: () => runEvidence(target, latest),
    check: async () => {
      latest = await viewDeployRun(context, target, discovered.id);
      if (
        latest.headSha !== target.expectedSha ||
        latest.headBranch !== target.branch
      ) {
        throw failure(
          context,
          `Deploy workflow run identity changed while waiting for ${target.role}.`,
          {
            code: "DEPLOY_WORKFLOW_IDENTITY_MISMATCH",
            instructions: [
              "Inspect the workflow run manually.",
              "Do not recreate the release tag or force-push deployment branches."
            ],
            evidence: runEvidence(target, latest)
          }
        );
      }
      if (latest.status !== "completed") {
        return { done: false };
      }
      if (latest.conclusion === "success") {
        return { done: true, value: latest };
      }
      if (
        ["failure", "timed_out"].includes(latest.conclusion) &&
        !rerunAttempted &&
        context.now() < overallDeadline
      ) {
        rerunAttempted = true;
        emit(
          context,
          "deploy:workflow-rerun-failed",
          `Rerunning failed deploy workflow jobs for ${target.role} run ${latest.id}.`,
          runEvidence(target, latest)
        );
        await gh(
          context,
          target,
          [
            "run",
            "rerun",
            String(latest.id),
            "--repo",
            context.repository,
            "--failed"
          ],
          `rerun failed deploy workflow jobs for ${target.role}`
        );
        context.stateChanged.push(
          `failed deploy workflow jobs rerun for ${target.role} run ${latest.id}`
        );
        return { done: false };
      }
      throw failure(
        context,
        `Deploy workflow run ${latest.id} for ${target.role} completed with conclusion ${latest.conclusion ?? "unknown"}.`,
        {
          code: "DEPLOY_WORKFLOW_RUN_FAILED",
          instructions: [
            `Open the workflow run and inspect the failed jobs: ${latest.url ?? "URL unavailable"}.`,
            ...deployWorkflowInstructions(target)
          ],
          evidence: runEvidence(target, latest)
        }
      );
    },
    timeout: () =>
      failure(
        context,
        `Deploy workflow run ${latest.id} for ${target.role} did not finish in time.`,
        {
          code: "DEPLOY_WORKFLOW_TIMEOUT",
          instructions: [
            `Open the workflow run and check for queued, waiting, or approval-blocked jobs: ${latest.url ?? "URL unavailable"}.`,
            ...deployWorkflowInstructions(target)
          ],
          evidence: runEvidence(target, latest)
        }
      )
  });
  emit(
    context,
    "deploy:workflow-success",
    `Deploy workflow run ${run.id} for ${target.role} succeeded.`,
    runEvidence(target, run)
  );
  return run;
}

function manualDeployInstructions(target, url) {
  if (target.role === "netlify") {
    return [
      `Open the provider dashboard for the site serving ${url}.`,
      `Confirm the production branch is ${target.branch} and auto publishing is enabled.`,
      "Trigger a production deploy from the dashboard; use Clear cache and deploy site if the smoke marker remains stale.",
      "Wait until the production deploy is published, then rerun the same release command."
    ];
  }
  if (target.role === "render") {
    return [
      `Open the provider dashboard for the service serving ${url}.`,
      `Confirm the deploy branch is ${target.branch} and auto-deploy is enabled.`,
      "Trigger Manual Deploy and choose Deploy latest commit if auto-deploy missed the merge.",
      "Wait until the deploy is live, then rerun the same release command."
    ];
  }
  if (target.role === "gh") {
    return [
      `Open the Pages deployment for ${url} and confirm the latest deployment used branch ${target.branch} at ${target.expectedSha}.`,
      "Confirm Pages Source is set to Actions and inspect the deploy workflow run for failures or approval blocks.",
      "Wait until the Pages deployment is live, then rerun the same release command."
    ];
  }
  return [
    `Open the provider dashboard for ${url}.`,
    `Confirm it deploys branch ${target.branch} at ${target.expectedSha}.`,
    "Trigger a manual production deploy if auto-deploy missed the merge, wait until it is live, then rerun the same release command."
  ];
}

async function cancelBody(response) {
  try {
    await response.body?.cancel?.();
  } catch {
    // Redirect handling must not fail because body cancellation failed.
  }
}

function markerResult(options) {
  return Object.freeze({
    url: options.url,
    markerUrl: options.markerUrl,
    finalUrl: options.finalUrl ?? options.markerUrl,
    expectedSha: options.expectedSha,
    commit: options.commit ?? null,
    status: options.status ?? null,
    redirects: options.redirects ?? 0,
    contentType: options.contentType ?? null,
    ok: options.ok === true,
    errorCode: options.errorCode ?? null,
    message: options.message
  });
}

export async function fetchSmokeMarker(options = {}) {
  const policy = options.policy ?? POLICY;
  assertPolicy(policy);
  const expectedSha = normalizeSha(options.expectedSha, "Expected smoke SHA");
  const baseUrl = normalizeSmokeUrl(options.url);
  const fetchImpl = options.fetchImpl ?? options.fetch ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    throw new TypeError("Smoke marker fetch requires a fetch function.");
  }
  const now = options.now ?? Date.now;
  if (typeof now !== "function") {
    throw new TypeError("Smoke marker fetch requires a now function.");
  }
  const requestTimeoutMs =
    options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  if (!Number.isFinite(requestTimeoutMs) || requestTimeoutMs <= 0) {
    throw new TypeError("Smoke marker requestTimeoutMs must be positive.");
  }

  const marker = new URL(policy.markerFile, baseUrl);
  marker.searchParams.set("release", expectedSha);
  marker.searchParams.set("t", String(now()));
  const markerUrl = marker.href;
  let current = marker;
  let redirects = 0;

  while (true) {
    let response;
    try {
      response = await fetchImpl(current.href, {
        method: "GET",
        redirect: "manual",
        headers: {
          accept: "application/json",
          "cache-control": "no-cache",
          pragma: "no-cache"
        },
        signal: AbortSignal.timeout(requestTimeoutMs)
      });
    } catch (error) {
      return markerResult({
        url: baseUrl,
        markerUrl,
        finalUrl: current.href,
        expectedSha,
        redirects,
        errorCode: "SMOKE_FETCH_FAILED",
        message: `Smoke marker fetch failed: ${error.message}`
      });
    }

    const status = response?.status;
    if (!Number.isInteger(status)) {
      return markerResult({
        url: baseUrl,
        markerUrl,
        finalUrl: current.href,
        expectedSha,
        redirects,
        errorCode: "SMOKE_RESPONSE_INVALID",
        message: "Smoke marker response did not include an HTTP status."
      });
    }
    const contentType =
      typeof response.headers?.get === "function"
        ? response.headers.get("content-type")
        : null;

    if (REDIRECT_STATUSES.has(status)) {
      const location =
        typeof response.headers?.get === "function"
          ? response.headers.get("location")
          : null;
      await cancelBody(response);
      if (!location) {
        return markerResult({
          url: baseUrl,
          markerUrl,
          finalUrl: current.href,
          expectedSha,
          status,
          redirects,
          contentType,
          errorCode: "SMOKE_REDIRECT_LOCATION_MISSING",
          message: `Smoke marker redirect ${status} did not include a Location header.`
        });
      }
      if (redirects >= policy.maxRedirects) {
        return markerResult({
          url: baseUrl,
          markerUrl,
          finalUrl: current.href,
          expectedSha,
          status,
          redirects,
          contentType,
          errorCode: "SMOKE_TOO_MANY_REDIRECTS",
          message: `Smoke marker exceeded ${policy.maxRedirects} redirects.`
        });
      }
      let next;
      try {
        next = new URL(location, current);
      } catch {
        return markerResult({
          url: baseUrl,
          markerUrl,
          finalUrl: current.href,
          expectedSha,
          status,
          redirects,
          contentType,
          errorCode: "SMOKE_REDIRECT_INVALID",
          message: `Smoke marker redirect location is invalid: ${location}`
        });
      }
      if (next.protocol !== "https:") {
        return markerResult({
          url: baseUrl,
          markerUrl,
          finalUrl: next.href,
          expectedSha,
          status,
          redirects,
          contentType,
          errorCode: "SMOKE_REDIRECT_NOT_HTTPS",
          message: `Smoke marker redirected to a non-HTTPS URL: ${next.href}`
        });
      }
      current = next;
      redirects += 1;
      continue;
    }

    let text;
    try {
      text = await response.text();
    } catch (error) {
      return markerResult({
        url: baseUrl,
        markerUrl,
        finalUrl: current.href,
        expectedSha,
        status,
        redirects,
        contentType,
        errorCode: "SMOKE_BODY_READ_FAILED",
        message: `Smoke marker body could not be read: ${error.message}`
      });
    }
    if (status !== 200) {
      return markerResult({
        url: baseUrl,
        markerUrl,
        finalUrl: current.href,
        expectedSha,
        status,
        redirects,
        contentType,
        errorCode: "SMOKE_HTTP_STATUS",
        message: `Smoke marker returned HTTP ${status}: ${String(text).slice(0, 200)}`
      });
    }

    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      return markerResult({
        url: baseUrl,
        markerUrl,
        finalUrl: current.href,
        expectedSha,
        status,
        redirects,
        contentType,
        errorCode: "SMOKE_MARKER_INVALID_JSON",
        message: "Smoke marker did not return valid JSON."
      });
    }
    const commit =
      isRecord(parsed) && typeof parsed.commit === "string"
        ? parsed.commit.toLowerCase()
        : null;
    if (
      !isRecord(parsed) ||
      parsed.version !== 1 ||
      commit === null ||
      !SHA_PATTERN.test(commit)
    ) {
      return markerResult({
        url: baseUrl,
        markerUrl,
        finalUrl: current.href,
        expectedSha,
        commit,
        status,
        redirects,
        contentType,
        errorCode: "SMOKE_MARKER_INVALID",
        message: "Smoke marker JSON must contain version 1 and a full commit SHA."
      });
    }
    const ok = commit === expectedSha;
    return markerResult({
      url: baseUrl,
      markerUrl,
      finalUrl: current.href,
      expectedSha,
      commit,
      status,
      redirects,
      contentType,
      ok,
      errorCode: ok ? null : "SMOKE_MARKER_STALE",
      message: ok
        ? `Smoke marker matches ${expectedSha}.`
        : `Smoke marker commit ${commit} does not match expected ${expectedSha}.`
    });
  }
}

async function waitForSmoke(context) {
  const entries = context.targets.flatMap((target) =>
    target.urls.map((url) => ({ target, url, key: `${target.role}\n${url}` }))
  );
  const latest = new Map();
  const startedAt = context.now();
  const deadline = startedAt + context.policy.waitsMs.smoke;
  emit(
    context,
    "deploy:smoke-waiting",
    `Waiting for smoke markers on ${entries.length} configured URL${entries.length === 1 ? "" : "s"}.`,
    {
      smokeUrls: entries.map((entry) => entry.url),
      expected: context.targets.map(
        (target) => `${target.role}@${target.expectedSha}`
      )
    }
  );

  return poll(context, {
    startedAt,
    deadline,
    heartbeatType: "deploy:smoke-waiting",
    heartbeatMessage: () => {
      const pending = entries.filter(
        (entry) => latest.get(entry.key)?.ok !== true
      );
      return `Still waiting for smoke markers: ${pending
        .map((entry) => `${entry.target.role} ${entry.url}`)
        .join(", ")}.`;
    },
    heartbeatEvidence: () => ({
      pendingUrls: entries
        .filter((entry) => latest.get(entry.key)?.ok !== true)
        .map((entry) => entry.url)
    }),
    check: async () => {
      for (const entry of entries) {
        if (latest.get(entry.key)?.ok === true) {
          continue;
        }
        const result = await fetchSmokeMarker({
          url: entry.url,
          expectedSha: entry.target.expectedSha,
          policy: context.policy,
          fetchImpl: context.fetchImpl,
          now: context.now,
          requestTimeoutMs: context.requestTimeoutMs
        });
        const withRole = Object.freeze({ role: entry.target.role, ...result });
        latest.set(entry.key, withRole);
        if (withRole.ok) {
          emit(
            context,
            "deploy:smoke-passed",
            `Smoke marker passed for ${entry.target.role} at ${entry.url}.`,
            {
              role: entry.target.role,
              branch: entry.target.branch,
              url: entry.url,
              expectedSha: entry.target.expectedSha,
              commit: withRole.commit,
              redirects: withRole.redirects
            }
          );
        }
      }
      const results = entries.map((entry) => latest.get(entry.key));
      return results.every((result) => result?.ok === true)
        ? { done: true, value: Object.freeze(results) }
        : { done: false };
    },
    timeout: () => {
      const pending = entries
        .map((entry) => ({ entry, result: latest.get(entry.key) }))
        .filter(({ result }) => result?.ok !== true);
      const staleOnly = pending.every(
        ({ result }) => result?.errorCode === "SMOKE_MARKER_STALE"
      );
      const instructions = [];
      const seenRoles = new Set();
      for (const { entry } of pending) {
        if (seenRoles.has(entry.target.role)) {
          continue;
        }
        seenRoles.add(entry.target.role);
        instructions.push(...manualDeployInstructions(entry.target, entry.url));
      }
      instructions.push(
        "Do not recreate the release tag or force-push deployment branches."
      );
      return failure(
        context,
        staleOnly
          ? "Smoke markers are stale for one or more configured URLs."
          : "Smoke markers did not pass for one or more configured URLs.",
        {
          code: staleOnly ? "DEPLOY_SMOKE_STALE" : "DEPLOY_SMOKE_FAILED",
          instructions,
          evidence: {
            pendingUrls: pending.map(({ entry }) => entry.url),
            expected: pending.map(
              ({ entry }) =>
                `${entry.target.role}@${entry.target.expectedSha}`
            ),
            observed: pending.map(
              ({ entry, result }) =>
                `${entry.url} ${result?.errorCode ?? "UNKNOWN"} ${result?.message ?? "no result"}`
            )
          }
        }
      );
    }
  });
}

export async function runDeployStage(options = {}) {
  const context = validateContext(options);
  emit(
    context,
    "deploy:start",
    `Checking deployment status and smoke markers for ${context.tag}.`,
    {
      targets: context.targets.map(
        (target) => `${target.role}:${target.branch}@${target.expectedSha}`
      )
    }
  );

  const workflowRuns = new Map();
  const workflowTargets = context.targets.filter(
    (target) => target.deployWorkflow !== null
  );
  if (workflowTargets.length > 0) {
    const overallDeadline = context.now() + context.policy.waitsMs.deployStatus;
    for (const target of workflowTargets) {
      workflowRuns.set(
        target.role,
        await waitForDeployWorkflow(context, target, overallDeadline)
      );
    }
  }
  for (const target of context.targets) {
    if (target.deployWorkflow === null) {
      emit(
        context,
        "deploy:manual-provider",
        `No deploy workflow configured for ${target.role}; smoke marker will verify ${target.branch}.`,
        {
          role: target.role,
          branch: target.branch,
          provider: target.provider,
          expectedSha: target.expectedSha,
          urls: [...target.urls]
        }
      );
    }
  }

  const smoke = await waitForSmoke(context);
  const deployments = context.targets.map((target) =>
    Object.freeze({
      role: target.role,
      branch: target.branch,
      provider: target.provider,
      expectedSha: target.expectedSha,
      deployWorkflow: target.deployWorkflow,
      workflowRun: workflowRuns.get(target.role) ?? null,
      smoke: Object.freeze(smoke.filter((result) => result.role === target.role))
    })
  );
  emit(
    context,
    "deploy:success",
    `Deployment smoke markers passed for ${context.tag}.`,
    {
      smokeUrls: smoke.map((result) => result.url),
      targets: deployments.map(
        (deployment) => `${deployment.role}@${deployment.expectedSha}`
      )
    }
  );
  return Object.freeze({
    deployments: Object.freeze(deployments),
    smoke,
    smokeUrls: Object.freeze(smoke.map((result) => result.url)),
    stateChanged: Object.freeze([...context.stateChanged])
  });
}
