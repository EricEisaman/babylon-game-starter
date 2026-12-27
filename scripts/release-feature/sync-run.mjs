import { branchNameError } from "./config.mjs";
import { ReleaseFailure } from "./output.mjs";
import { POLICY, assertPolicy } from "./policy.mjs";
import { SYNC_WORKFLOW_FILE } from "./sync-workflow.mjs";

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

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function defaultSleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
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
    stage: "workflow",
    message,
    code: options.code ?? "SYNC_WORKFLOW_FAILED",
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
  if (typeof options.run !== "function") {
    throw new TypeError("Sync workflow watching requires a command runner.");
  }
  const plan = options.plan;
  if (!isRecord(plan) || !isRecord(plan.repository) || !isRecord(plan.source)) {
    throw new TypeError("Sync workflow watching requires a release plan.");
  }
  const repository = plan.repository.slug;
  if (typeof repository !== "string" || !REPOSITORY_PATTERN.test(repository)) {
    throw new TypeError("Release plan repository slug is invalid.");
  }
  const tagError = branchNameError(plan.tag, policy);
  if (tagError !== null) {
    throw new TypeError(`Release plan tag is invalid: ${tagError}`);
  }
  if (typeof plan.source.sha !== "string" || !SHA_PATTERN.test(plan.source.sha)) {
    throw new TypeError("Release plan source SHA is invalid.");
  }
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? defaultSleep;
  const emit = options.emit ?? (() => {});
  if (typeof now !== "function" || typeof sleep !== "function") {
    throw new TypeError("Sync workflow watching requires now and sleep functions.");
  }
  if (typeof emit !== "function") {
    throw new TypeError("Sync workflow watching emit must be a function.");
  }
  if (
    options.forceDispatch !== undefined &&
    typeof options.forceDispatch !== "boolean"
  ) {
    throw new TypeError("Sync workflow forceDispatch must be a boolean.");
  }
  return {
    policy,
    run: options.run,
    cwd: options.cwd,
    repository,
    tag: plan.tag,
    sourceSha: plan.source.sha.toLowerCase(),
    lockRef: plan.lockRef ?? policy.lockRef,
    resumeCommand: options.resumeCommand ?? null,
    now,
    sleep,
    emit,
    stateChanged: [...(options.stateChanged ?? [])],
    dispatched: false,
    rerunFailedJobs: false,
    forceDispatch: options.forceDispatch === true
  };
}

function emit(context, type, message, evidence = {}) {
  context.emit({
    stage: "workflow",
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

async function gh(context, args, action) {
  try {
    return await context.run("gh", args, { cwd: context.cwd });
  } catch (cause) {
    throw failure(context, `Could not ${action}.`, {
      code: "SYNC_WORKFLOW_COMMAND_FAILED",
      instructions: [
        "Check that gh is authenticated for the repository and that Actions is enabled.",
        "Check repository permissions for workflow runs and workflow dispatch.",
        "Do not recreate the release tag."
      ],
      evidence: { action, command: `gh ${args.join(" ")}` },
      cause
    });
  }
}

function parseJson(context, result, action) {
  try {
    return JSON.parse(result.stdout);
  } catch (cause) {
    throw failure(context, `Could not parse gh output while trying to ${action}.`, {
      code: "SYNC_WORKFLOW_OUTPUT_INVALID",
      instructions: [
        "Run the same gh command manually and inspect its JSON output.",
        "Do not recreate the release tag."
      ],
      evidence: { action },
      cause
    });
  }
}

function normalizeRun(context, value) {
  if (!isRecord(value)) {
    throw failure(context, "Sync workflow run output was not an object.", {
      code: "SYNC_WORKFLOW_OUTPUT_INVALID",
      instructions: ["Inspect the workflow run manually, then rerun the release command."]
    });
  }
  const id = value.databaseId;
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw failure(context, "Sync workflow run did not include a valid run id.", {
      code: "SYNC_WORKFLOW_OUTPUT_INVALID",
      instructions: ["Inspect the workflow run manually, then rerun the release command."],
      evidence: { runId: String(id) }
    });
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

async function listRuns(context) {
  const result = await gh(
    context,
    [
      "run",
      "list",
      "--repo",
      context.repository,
      "--workflow",
      SYNC_WORKFLOW_FILE,
      "--branch",
      context.tag,
      "--limit",
      "20",
      "--json",
      RUN_FIELDS
    ],
    "list sync workflow runs"
  );
  const parsed = parseJson(context, result, "list sync workflow runs");
  if (!Array.isArray(parsed)) {
    throw failure(context, "Sync workflow run list was not an array.", {
      code: "SYNC_WORKFLOW_OUTPUT_INVALID",
      instructions: ["Inspect workflow runs manually, then rerun the release command."]
    });
  }
  return parsed
    .map((entry) => normalizeRun(context, entry))
    .filter(
      (run) =>
        run.headBranch === context.tag &&
        run.headSha === context.sourceSha &&
        ["push", "workflow_dispatch"].includes(run.event)
    )
    .sort((left, right) => right.id - left.id);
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
        elapsedMs: current - options.startedAt
      });
    }
    await context.sleep(Math.min(delay, options.deadline - current));
    delay = Math.min(context.policy.pollingMs.maximum, delay * 2);
  }
}

async function dispatchWorkflow(context) {
  context.dispatched = true;
  emit(
    context,
    "sync-workflow:dispatch",
    `Dispatching sync workflow for ${context.tag}.`
  );
  await gh(
    context,
    [
      "workflow",
      "run",
      SYNC_WORKFLOW_FILE,
      "--repo",
      context.repository,
      "--ref",
      context.tag,
      "-f",
      `feature_ref=${context.tag}`
    ],
    "dispatch the sync workflow"
  );
  context.stateChanged.push(`sync workflow dispatched for ${context.tag}`);
}

async function discoverRun(context) {
  if (context.forceDispatch) {
    const existingRuns = await listRuns(context);
    const existingIds = new Set(existingRuns.map((run) => run.id));
    await dispatchWorkflow(context);
    const startedAt = context.now();
    return poll(context, {
      startedAt,
      deadline: startedAt + context.policy.waitsMs.workflowDiscovery,
      heartbeatType: "sync-workflow:discovering",
      heartbeatMessage: () =>
        `Waiting for dispatched sync workflow run for ${context.tag}.`,
      check: async () => {
        const runs = await listRuns(context);
        const run = runs.find((candidate) => !existingIds.has(candidate.id));
        return run ? { done: true, value: run } : { done: false };
      },
      timeout: () =>
        failure(
          context,
          `Dispatched sync workflow run did not appear for ${context.tag}.`,
          {
            code: "SYNC_WORKFLOW_NOT_FOUND",
            instructions: [
              "Check that Actions is enabled and workflow dispatch is permitted.",
              "Do not recreate the release tag."
            ]
          }
        )
    });
  }
  const startedAt = context.now();
  let deadline = startedAt + context.policy.waitsMs.workflowDiscovery;
  let dispatched = false;

  while (true) {
    const run = await poll(context, {
      startedAt,
      deadline,
      heartbeatType: "sync-workflow:discovering",
      heartbeatMessage: () =>
        `Waiting for sync workflow run for ${context.tag}.`,
      check: async () => {
        const runs = await listRuns(context);
        return runs.length === 0
          ? { done: false }
          : { done: true, value: runs[0] };
      },
      timeout: () =>
        failure(context, `No sync workflow run appeared for ${context.tag}.`, {
          code: "SYNC_WORKFLOW_NOT_FOUND",
          instructions: [
            "Check that Actions is enabled and the sync workflow exists on the tagged commit.",
            "Check whether the tag push was made with credentials that suppress workflow triggers.",
            "Do not recreate the release tag."
          ]
        })
    }).catch(async (error) => {
      if (
        dispatched ||
        !(error instanceof ReleaseFailure) ||
        error.code !== "SYNC_WORKFLOW_NOT_FOUND"
      ) {
        throw error;
      }
      dispatched = true;
      await dispatchWorkflow(context);
      deadline = context.now() + context.policy.waitsMs.workflowDiscovery;
      return null;
    });
    if (run !== null) {
      return run;
    }
  }
}

async function viewRun(context, runId) {
  const result = await gh(
    context,
    [
      "run",
      "view",
      String(runId),
      "--repo",
      context.repository,
      "--json",
      RUN_VIEW_FIELDS
    ],
    "read the sync workflow run"
  );
  return normalizeRun(
    context,
    parseJson(context, result, "read the sync workflow run")
  );
}

function runEvidence(run) {
  return {
    runId: run.id,
    runUrl: run.url,
    runStatus: run.status,
    runConclusion: run.conclusion,
    runAttempt: run.attempt,
    failedJobs: failedJobNames(run)
  };
}

async function watchRun(context, initialRun) {
  const startedAt = context.now();
  const deadline = startedAt + context.policy.waitsMs.syncWorkflow;
  let latest = initialRun;
  let rerunAttempted = false;

  return poll(context, {
    startedAt,
    deadline,
    heartbeatType: "sync-workflow:waiting",
    heartbeatMessage: () =>
      `Waiting for sync workflow run ${latest.id}: ${latest.status ?? "unknown"}.`,
    check: async () => {
      latest = await viewRun(context, initialRun.id);
      if (latest.headSha !== context.sourceSha || latest.headBranch !== context.tag) {
        throw failure(context, "Sync workflow run identity changed while waiting.", {
          code: "SYNC_WORKFLOW_IDENTITY_MISMATCH",
          instructions: [
            "Inspect the workflow run manually.",
            "Do not recreate the release tag or force-push sync branches."
          ],
          evidence: runEvidence(latest)
        });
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
        context.now() < deadline
      ) {
        rerunAttempted = true;
        context.rerunFailedJobs = true;
        emit(
          context,
          "sync-workflow:rerun-failed",
          `Rerunning failed sync workflow jobs for run ${latest.id}.`,
          runEvidence(latest)
        );
        await gh(
          context,
          ["run", "rerun", String(latest.id), "--repo", context.repository, "--failed"],
          "rerun failed sync workflow jobs"
        );
        context.stateChanged.push(
          `failed sync workflow jobs rerun for run ${latest.id}`
        );
        return { done: false };
      }
      throw failure(
        context,
        `Sync workflow run ${latest.id} completed with conclusion ${latest.conclusion ?? "unknown"}.`,
        {
          code: "SYNC_WORKFLOW_RUN_FAILED",
          instructions: [
            `Open the workflow run and inspect the failed jobs: ${latest.url ?? "URL unavailable"}.`,
            "Fix the cause on the source branch or sync branch manually.",
            "Do not recreate the release tag or force-push sync branches.",
            "Rerunning the release command will rerun failed jobs for this existing workflow run."
          ],
          evidence: runEvidence(latest)
        }
      );
    },
    timeout: () =>
      failure(context, `Sync workflow run ${latest.id} did not finish in time.`, {
        code: "SYNC_WORKFLOW_TIMEOUT",
        instructions: [
          `Open the workflow run and check for queued, waiting, or approval-blocked jobs: ${latest.url ?? "URL unavailable"}.`,
          "Approve or cancel the blocked run manually if needed.",
          "Do not recreate the release tag."
        ],
        evidence: runEvidence(latest)
      })
  });
}

export async function waitForSyncWorkflow(options = {}) {
  const context = validateContext(options);
  const discovered = await discoverRun(context);
  emit(
    context,
    "sync-workflow:found",
    `Found sync workflow run ${discovered.id} for ${context.tag}.`,
    runEvidence(discovered)
  );
  const run = await watchRun(context, discovered);
  emit(
    context,
    "sync-workflow:success",
    `Sync workflow run ${run.id} succeeded.`,
    runEvidence(run)
  );
  return Object.freeze({
    run,
    dispatched: context.dispatched,
    rerunFailedJobs: context.rerunFailedJobs,
    stateChanged: Object.freeze([...context.stateChanged])
  });
}
