import { branchNameError } from "./config.mjs";
import { targetIdentity } from "./deployment-identity.mjs";
import { ReleaseFailure } from "./output.mjs";
import { POLICY, assertPolicy } from "./policy.mjs";
import { inspectTargetState as defaultInspectTargetState } from "./target-state.mjs";

const PR_FIELDS = [
  "number",
  "url",
  "state",
  "isDraft",
  "headRefName",
  "headRefOid",
  "baseRefName",
  "baseRefOid",
  "isCrossRepository",
  "mergeable",
  "mergeStateStatus",
  "reviewDecision",
  "statusCheckRollup",
  "mergedAt",
  "mergeCommit"
].join(",");
const SHA_PATTERN = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;
const REPOSITORY_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const REMOTE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
const STALL_REASONS = new Set([
  "pr-not-found",
  "merge-state-unknown",
  "merge-state-blocked",
  "base-state-settling",
  "reopened"
]);

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function defaultSleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function syncBranchNameError(branch, role) {
  if (typeof branch !== "string" || branch.length === 0) {
    return "must be a non-empty string";
  }
  if (!branch.startsWith(`sync/${role}/`)) {
    return `must start with sync/${role}/`;
  }
  if (branch.length > 255) {
    return "must be at most 255 characters";
  }
  if (/[\u0000-\u0020\u007f~^:?*\[\\]/.test(branch)) {
    return "contains characters that are not valid in a branch name";
  }
  if (
    branch.includes("..") ||
    branch.includes("//") ||
    branch.includes("@{") ||
    branch === "@" ||
    branch.endsWith("/") ||
    branch.endsWith(".")
  ) {
    return "contains an invalid branch-name sequence";
  }
  for (const segment of branch.split("/")) {
    if (
      segment.length === 0 ||
      segment.startsWith(".") ||
      segment.endsWith(".lock")
    ) {
      return "contains an invalid branch-name segment";
    }
  }
  return null;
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
    stage: options.stage ?? "merge",
    message,
    code: options.code ?? "SYNC_PR_MERGE_FAILED",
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

function targetEvidence(target, extra = {}) {
  return {
    role: target.role,
    targetBranch: target.branch,
    syncBranch: target.syncBranch,
    ...extra
  };
}

function validateContext(options) {
  const policy = options.policy ?? POLICY;
  assertPolicy(policy);
  if (typeof options.run !== "function") {
    throw new TypeError("Sync PR merging requires a command runner.");
  }
  const plan = options.plan;
  if (!isRecord(plan) || !isRecord(plan.repository) || !isRecord(plan.source)) {
    throw new TypeError("Sync PR merging requires a release plan.");
  }
  if (
    typeof plan.repository.slug !== "string" ||
    !REPOSITORY_PATTERN.test(plan.repository.slug)
  ) {
    throw new TypeError("Release plan repository slug is invalid.");
  }
  if (branchNameError(plan.tag, policy) !== null) {
    throw new TypeError("Release plan tag is invalid.");
  }
  if (typeof plan.source.sha !== "string" || !SHA_PATTERN.test(plan.source.sha)) {
    throw new TypeError("Release plan source SHA is invalid.");
  }
  if (
    typeof plan.remote !== "string" ||
    !REMOTE_PATTERN.test(plan.remote) ||
    plan.remote.includes("..") ||
    plan.remote.endsWith("/") ||
    plan.remote.endsWith(".")
  ) {
    throw new TypeError("Release plan remote name is invalid.");
  }
  const rawTargets = options.targets ?? plan.targets;
  if (!Array.isArray(rawTargets) || rawTargets.length === 0) {
    throw new TypeError("Sync PR merging requires at least one target.");
  }
  const seenRoles = new Set();
  const seenBranches = new Set();
  const seenSyncBranches = new Set();
  const targets = rawTargets.map((target) => {
    if (!isRecord(target) || typeof target.role !== "string") {
      throw new TypeError("Sync PR target is invalid.");
    }
    if (!Object.hasOwn(policy.roles, target.role) || seenRoles.has(target.role)) {
      throw new TypeError(`Sync PR target role is invalid or repeated: ${target.role}`);
    }
    if (branchNameError(target.branch, policy) !== null || seenBranches.has(target.branch)) {
      throw new TypeError(`Sync PR target branch is invalid or repeated: ${target.branch}`);
    }
    const syncBranchError = syncBranchNameError(target.syncBranch, target.role);
    if (syncBranchError !== null || seenSyncBranches.has(target.syncBranch)) {
      throw new TypeError(
        `Sync PR sync branch is invalid or repeated: ${target.syncBranch} (${syncBranchError ?? "repeated"})`
      );
    }
    seenRoles.add(target.role);
    seenBranches.add(target.branch);
    seenSyncBranches.add(target.syncBranch);
    const identity = targetIdentity(
      { role: target.role, branch: target.branch, repository: plan.repository },
      policy
    );
    for (const field of ["provider", "host", "type", "basePath", "preserveSettings"]) {
      if (Object.hasOwn(target, field) && target[field] !== identity[field]) {
        throw new TypeError(`Sync PR target ${target.role} identity field ${field} drifted.`);
      }
    }
    return Object.freeze({ ...target, identity });
  });
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? defaultSleep;
  const emit = options.emit ?? (() => {});
  const inspectTargetState = options.inspectTargetState ?? defaultInspectTargetState;
  if (typeof now !== "function" || typeof sleep !== "function") {
    throw new TypeError("Sync PR merging requires now and sleep functions.");
  }
  if (typeof emit !== "function" || typeof inspectTargetState !== "function") {
    throw new TypeError("Sync PR merging requires emit and inspectTargetState functions.");
  }
  const startedAt = now();
  return {
    policy,
    run: options.run,
    cwd: options.cwd,
    plan,
    targets: Object.freeze(targets),
    repository: plan.repository.slug,
    remote: plan.remote,
    tag: plan.tag,
    sourceSha: plan.source.sha.toLowerCase(),
    lockRef: plan.lockRef ?? policy.lockRef,
    resumeCommand: options.resumeCommand ?? null,
    now,
    sleep,
    emit,
    inspectTargetState,
    startedAt,
    deadline: startedAt + policy.waitsMs.prMerge,
    stateChanged: [...(options.stateChanged ?? [])],
    validatedHeads: new Set(),
    reopenedPullRequests: new Set(),
    pendingSince: new Map()
  };
}

function emit(context, type, message, evidence = {}) {
  context.emit({
    stage: "merge",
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

async function command(context, name, args, action, options = {}) {
  try {
    return await context.run(name, args, {
      cwd: context.cwd,
      check: options.check
    });
  } catch (cause) {
    throw failure(context, `Could not ${action}.`, {
      stage: options.stage,
      code: options.code ?? "SYNC_PR_COMMAND_FAILED",
      instructions: options.instructions ?? [
        "Check gh authentication, repository permissions, and network access.",
        "Do not recreate the release tag or force-push sync branches."
      ],
      evidence: {
        ...(options.evidence ?? {}),
        action,
        command: `${name} ${args.join(" ")}`
      },
      cause
    });
  }
}

function parseJson(context, result, action, evidence = {}) {
  try {
    return JSON.parse(result.stdout);
  } catch (cause) {
    throw failure(context, `Could not parse gh output while trying to ${action}.`, {
      code: "SYNC_PR_OUTPUT_INVALID",
      instructions: [
        "Run the same gh command manually and inspect its JSON output.",
        "Do not recreate the release tag or force-push sync branches."
      ],
      evidence: { ...evidence, action },
      cause
    });
  }
}

async function remoteBranchShas(context, branches) {
  const uniqueBranches = [...new Set(branches)];
  const result = await command(
    context,
    "git",
    [
      "ls-remote",
      "--heads",
      context.remote,
      ...uniqueBranches.map((branch) => `refs/heads/${branch}`)
    ],
    "read remote target and sync branches"
  );
  const shas = new Map(uniqueBranches.map((branch) => [branch, null]));
  for (const line of result.stdout.split(/\r?\n/).filter(Boolean)) {
    const match = /^([0-9a-f]{40}|[0-9a-f]{64})\trefs\/heads\/(.+)$/i.exec(line);
    if (!match || !shas.has(match[2])) {
      throw failure(context, "Remote branch output could not be parsed.", {
        code: "REMOTE_BRANCH_OUTPUT_INVALID",
        instructions: ["Inspect remote branches manually, then rerun the release command."],
        evidence: { line }
      });
    }
    shas.set(match[2], match[1].toLowerCase());
  }
  return shas;
}

async function fetchBranches(context, branchShas) {
  const refspecs = [...branchShas.entries()]
    .filter(([, sha]) => sha !== null)
    .map(
      ([branch]) =>
        `+refs/heads/${branch}:refs/remotes/${context.remote}/${branch}`
    );
  if (refspecs.length === 0) {
    return;
  }
  await command(
    context,
    "git",
    ["fetch", "--no-tags", context.remote, ...refspecs],
    "fetch remote target and sync branches"
  );
}

async function isAncestor(context, ancestor, descendant) {
  const result = await command(
    context,
    "git",
    ["merge-base", "--is-ancestor", ancestor, descendant],
    "check commit ancestry",
    { check: false }
  );
  if (result.code === 0) {
    return true;
  }
  if (result.code === 1) {
    return false;
  }
  throw failure(context, "Commit ancestry check failed.", {
    code: "ANCESTRY_CHECK_FAILED",
    instructions: ["Fetch the target and sync branches manually, then rerun."],
    evidence: { ancestor, descendant, exitCode: result.code }
  });
}

async function inspectCommit(context, target, commitSha) {
  try {
    return await context.inspectTargetState({
      run: context.run,
      cwd: context.cwd,
      sourceSha: context.sourceSha,
      target: target.identity,
      commitSha,
      stage: "merge"
    });
  } catch (cause) {
    if (cause instanceof ReleaseFailure && cause.stateChanged.length > 0) {
      throw cause;
    }
    throw failure(
      context,
      `Could not inspect ${target.role} target state at ${commitSha}.`,
      {
        code: "TARGET_STATE_INSPECTION_FAILED",
        instructions: [
          "Fetch the target and sync branches manually and inspect the commit tree.",
          "Do not force-push the sync branch."
        ],
        evidence: targetEvidence(target, { commitSha }),
        cause
      }
    );
  }
}

function normalizePullRequest(context, target, value) {
  if (!isRecord(value) || !Number.isSafeInteger(value.number) || value.number <= 0) {
    throw failure(context, "Sync pull request output was invalid.", {
      code: "SYNC_PR_OUTPUT_INVALID",
      instructions: ["Inspect sync pull requests manually, then rerun."],
      evidence: targetEvidence(target)
    });
  }
  const mergeCommitSha =
    isRecord(value.mergeCommit) && typeof value.mergeCommit.oid === "string"
      ? value.mergeCommit.oid.toLowerCase()
      : null;
  return Object.freeze({
    number: value.number,
    url: value.url ?? null,
    state: value.state ?? null,
    isDraft: value.isDraft === true,
    headRefName: value.headRefName ?? null,
    headSha:
      typeof value.headRefOid === "string" ? value.headRefOid.toLowerCase() : null,
    baseRefName: value.baseRefName ?? null,
    baseSha:
      typeof value.baseRefOid === "string" ? value.baseRefOid.toLowerCase() : null,
    isCrossRepository: value.isCrossRepository === true,
    mergeable: value.mergeable ?? null,
    mergeStateStatus: value.mergeStateStatus ?? null,
    reviewDecision: value.reviewDecision ?? null,
    statusCheckRollup: Array.isArray(value.statusCheckRollup)
      ? value.statusCheckRollup
      : [],
    mergedAt: value.mergedAt ?? null,
    mergeCommitSha
  });
}

async function listPullRequests(context, target) {
  const result = await command(
    context,
    "gh",
    [
      "pr",
      "list",
      "--repo",
      context.repository,
      "--head",
      target.syncBranch,
      "--base",
      target.branch,
      "--state",
      "all",
      "--limit",
      "20",
      "--json",
      PR_FIELDS
    ],
    `list sync pull requests for ${target.role}`,
    { evidence: targetEvidence(target) }
  );
  const parsed = parseJson(
    context,
    result,
    `list sync pull requests for ${target.role}`,
    targetEvidence(target)
  );
  if (!Array.isArray(parsed)) {
    throw failure(context, "Sync pull request list was not an array.", {
      code: "SYNC_PR_OUTPUT_INVALID",
      instructions: ["Inspect sync pull requests manually, then rerun."],
      evidence: targetEvidence(target)
    });
  }
  return parsed
    .map((entry) => normalizePullRequest(context, target, entry))
    .filter(
      (pr) =>
        !pr.isCrossRepository &&
        pr.headRefName === target.syncBranch &&
        pr.baseRefName === target.branch
    )
    .sort((left, right) => right.number - left.number);
}

function checkSummary(pr) {
  const pending = [];
  const failed = [];
  for (const check of pr.statusCheckRollup) {
    if (!isRecord(check)) {
      continue;
    }
    const name = check.name ?? check.context ?? "unnamed check";
    if (check.__typename === "StatusContext" || typeof check.state === "string") {
      if (["PENDING", "EXPECTED"].includes(check.state)) {
        pending.push(name);
      } else if (["FAILURE", "ERROR"].includes(check.state)) {
        failed.push(`${name} (${check.state})`);
      }
      continue;
    }
    if (check.status !== "COMPLETED") {
      pending.push(name);
    } else if (
      !["SUCCESS", "NEUTRAL", "SKIPPED"].includes(check.conclusion)
    ) {
      failed.push(`${name} (${check.conclusion ?? "unknown"})`);
    }
  }
  return { pending, failed };
}

function pullRequestEvidence(target, pr, extra = {}) {
  return targetEvidence(target, {
    pullRequest: pr.number,
    pullRequestUrl: pr.url,
    pullRequestState: pr.state,
    headSha: pr.headSha,
    baseSha: pr.baseSha,
    mergeable: pr.mergeable,
    mergeStateStatus: pr.mergeStateStatus,
    reviewDecision: pr.reviewDecision,
    ...extra
  });
}

async function validatePullRequestTree(context, target, pr) {
  const key = `${target.role}:${pr.headSha}`;
  if (context.validatedHeads.has(key)) {
    return;
  }
  const state = await inspectCommit(context, target, pr.headSha);
  if (!state.satisfied) {
    throw failure(
      context,
      `Sync pull request for ${target.role} has the wrong tree.`,
      {
        code: "SYNC_PR_TREE_MISMATCH",
        instructions: [
          `Open the pull request and inspect the sync branch tree: ${pr.url ?? "URL unavailable"}.`,
          "Repair the sync branch manually without force-pushing, or delete the sync branch and rerun the sync workflow.",
          "Do not merge this pull request."
        ],
        evidence: pullRequestEvidence(target, pr, {
          problems: (state.problems ?? []).map(
            (problem) => `${problem.code}: ${problem.message}`
          )
        })
      }
    );
  }
  context.validatedHeads.add(key);
}

function assessPullRequest(context, target, pr, targetSha) {
  const checks = checkSummary(pr);
  if (pr.isDraft) {
    throw failure(context, `Sync pull request for ${target.role} is a draft.`, {
      code: "SYNC_PR_DRAFT",
      instructions: [
        `Mark the pull request ready for review manually: ${pr.url ?? "URL unavailable"}.`
      ],
      evidence: pullRequestEvidence(target, pr)
    });
  }
  if (pr.reviewDecision === "CHANGES_REQUESTED") {
    throw failure(
      context,
      `Sync pull request for ${target.role} has changes requested.`,
      {
        code: "SYNC_PR_CHANGES_REQUESTED",
        instructions: [
          `Resolve the requested changes manually: ${pr.url ?? "URL unavailable"}.`,
          "Do not force-push the sync branch."
        ],
        evidence: pullRequestEvidence(target, pr)
      }
    );
  }
  if (pr.mergeable === "CONFLICTING" || pr.mergeStateStatus === "DIRTY") {
    throw failure(context, `Sync pull request for ${target.role} conflicts.`, {
      code: "SYNC_PR_CONFLICT",
      instructions: [
        `Open the pull request and inspect the conflict: ${pr.url ?? "URL unavailable"}.`,
        "Repair the sync branch manually without force-pushing, or delete the sync branch and rerun the sync workflow.",
        "Do not merge this pull request."
      ],
      evidence: pullRequestEvidence(target, pr)
    });
  }
  if (pr.mergeStateStatus === "BEHIND") {
    throw failure(
      context,
      `Sync pull request for ${target.role} is behind its target branch.`,
      {
        code: "SYNC_PR_BEHIND",
        instructions: [
          "Delete the sync branch manually and rerun the sync workflow so it is rebuilt from the current target branch.",
          "Do not force-push the sync branch."
        ],
        evidence: pullRequestEvidence(target, pr, { targetSha })
      }
    );
  }
  if (checks.failed.length > 0) {
    throw failure(
      context,
      `Sync pull request for ${target.role} has failed checks.`,
      {
        code: "SYNC_PR_CHECKS_FAILED",
        instructions: [
          `Open the pull request and inspect the failed checks: ${pr.url ?? "URL unavailable"}.`,
          "Fix the cause on the source branch or sync branch manually.",
          "Do not force-push the sync branch."
        ],
        evidence: pullRequestEvidence(target, pr, { failedChecks: checks.failed })
      }
    );
  }
  const pending = [];
  if (pr.baseSha !== targetSha) {
    pending.push("base-state-settling");
  }
  if (pr.mergeable === "UNKNOWN" || pr.mergeStateStatus === "UNKNOWN") {
    pending.push("merge-state-unknown");
  }
  if (checks.pending.length > 0) {
    pending.push("checks-pending");
  }
  if (pr.mergeStateStatus === "BLOCKED" && checks.pending.length === 0) {
    pending.push("merge-state-blocked");
  }
  return { pending, checks };
}

function notePending(context, target, pr, reasons) {
  const current = context.now();
  const grace = context.policy.waitsMs.workflowDiscovery;
  for (const reason of reasons) {
    const key = `${target.role}:${pr?.headSha ?? "none"}:${reason}`;
    if (!context.pendingSince.has(key)) {
      context.pendingSince.set(key, current);
    }
    const elapsed = current - context.pendingSince.get(key);
    if (STALL_REASONS.has(reason) && elapsed > grace) {
      const messages = {
        "pr-not-found": `No sync pull request appeared for ${target.role}.`,
        "merge-state-unknown": `Merge state for ${target.role} did not settle.`,
        "merge-state-blocked": `Sync pull request for ${target.role} is blocked with no pending checks.`,
        "base-state-settling": `Base state for ${target.role} did not settle.`,
        reopened: `Sync pull request for ${target.role} did not reopen.`
      };
      throw failure(context, messages[reason], {
        stage: reason === "pr-not-found" ? "workflow" : "merge",
        code:
          reason === "pr-not-found"
            ? "SYNC_PR_NOT_FOUND"
            : "SYNC_PR_STALLED",
        instructions:
          reason === "pr-not-found"
            ? [
                "Inspect the sync workflow run for pull request creation errors.",
                `Manually create a pull request from ${target.syncBranch} into ${target.branch} if the sync branch is correct, or rerun the sync workflow.`,
                "Do not recreate the release tag."
              ]
            : [
                `Open the pull request and inspect required checks, approvals, and branch protection: ${pr?.url ?? "URL unavailable"}.`,
                "If required checks never started, close and reopen the pull request manually to trigger them.",
                "Do not force-push the sync branch."
              ],
        evidence: pr
          ? pullRequestEvidence(target, pr, { pendingReason: reason, elapsedMs: elapsed })
          : targetEvidence(target, { pendingReason: reason, elapsedMs: elapsed })
      });
    }
  }
}

async function collectTarget(context, target, branchShas) {
  const targetSha = branchShas.get(target.branch);
  const syncSha = branchShas.get(target.syncBranch);
  if (targetSha === null) {
    throw failure(context, `Target branch ${target.branch} does not exist.`, {
      code: "TARGET_BRANCH_MISSING",
      instructions: [
        "Bootstrap or restore the target branch manually.",
        "Do not recreate the release tag."
      ],
      evidence: targetEvidence(target)
    });
  }
  const targetState = await inspectCommit(context, target, targetSha);
  const pullRequests = await listPullRequests(context, target);
  const merged = pullRequests.filter((pr) => pr.state === "MERGED");
  const active = pullRequests.filter((pr) => ["OPEN", "CLOSED"].includes(pr.state));

  if (targetState.satisfied) {
    let mergedPr = null;
    for (const pr of merged) {
      if (
        pr.mergeCommitSha &&
        (await isAncestor(context, pr.mergeCommitSha, targetSha))
      ) {
        mergedPr = pr;
        break;
      }
    }
    return {
      target,
      targetSha,
      syncSha,
      targetState,
      pr: mergedPr,
      status: mergedPr ? "already-merged" : "already-satisfied",
      pending: []
    };
  }

  if (active.length === 0) {
    if (merged.length > 0) {
      const pr = merged[0];
      throw failure(
        context,
        `Sync pull request for ${target.role} merged but the target is not satisfied.`,
        {
          code: "SYNC_PR_LANDING_MISMATCH",
          instructions: [
            `Open the merged pull request and inspect the target branch: ${pr.url ?? "URL unavailable"}.`,
            "Check whether the target branch was reset or changed after the merge.",
            "Do not force-push the target or sync branch."
          ],
          evidence: pullRequestEvidence(target, pr, {
            targetSha,
            mergeCommitSha: pr.mergeCommitSha,
            problems: (targetState.problems ?? []).map(
              (problem) => `${problem.code}: ${problem.message}`
            )
          })
        }
      );
    }
    notePending(context, target, null, ["pr-not-found"]);
    return {
      target,
      targetSha,
      syncSha,
      targetState,
      pr: null,
      status: "pending",
      pending: ["pr-not-found"]
    };
  }

  const pr = active.find((candidate) => candidate.headSha === syncSha) ?? active[0];
  if (syncSha === null || pr.headSha !== syncSha) {
    throw failure(
      context,
      `Sync branch for ${target.role} does not match its pull request head.`,
      {
        code: "SYNC_BRANCH_HEAD_MISMATCH",
        instructions: [
          `Inspect the pull request head and sync branch manually: ${pr.url ?? "URL unavailable"}.`,
          syncSha === null
            ? `Restore ${target.syncBranch} at ${pr.headSha} manually, then rerun.`
            : "Repair the sync branch manually without force-pushing, or close the pull request and rerun the sync workflow.",
          "Do not merge this pull request."
        ],
        evidence: pullRequestEvidence(target, pr, { targetSha, syncSha })
      }
    );
  }

  await validatePullRequestTree(context, target, pr);

  if (pr.state === "CLOSED") {
    if (!context.reopenedPullRequests.has(pr.number)) {
      await command(
        context,
        "gh",
        ["pr", "reopen", String(pr.number), "--repo", context.repository],
        `reopen sync pull request for ${target.role}`,
        { evidence: pullRequestEvidence(target, pr) }
      );
      context.reopenedPullRequests.add(pr.number);
      context.stateChanged.push(
        `sync pull request #${pr.number} reopened for ${target.role}`
      );
      emit(
        context,
        "sync-pr:reopened",
        `Reopened sync pull request #${pr.number} for ${target.role}.`,
        pullRequestEvidence(target, pr)
      );
    }
    notePending(context, target, pr, ["reopened"]);
    return {
      target,
      targetSha,
      syncSha,
      targetState,
      pr,
      status: "pending",
      pending: ["reopened"]
    };
  }

  const assessment = assessPullRequest(context, target, pr, targetSha);
  if (assessment.pending.length > 0) {
    notePending(context, target, pr, assessment.pending);
  }
  return {
    target,
    targetSha,
    syncSha,
    targetState,
    pr,
    status: assessment.pending.length === 0 ? "ready" : "pending",
    pending: assessment.pending,
    checks: assessment.checks
  };
}

async function collectAll(context) {
  const branches = context.targets.flatMap((target) => [
    target.branch,
    target.syncBranch
  ]);
  const branchShas = await remoteBranchShas(context, branches);
  await fetchBranches(context, branchShas);
  const entries = [];
  for (const target of context.targets) {
    entries.push(await collectTarget(context, target, branchShas));
  }
  return entries;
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
    if (current >= context.deadline) {
      throw options.timeout(result.value);
    }
    if (current - lastHeartbeat >= context.policy.pollingMs.heartbeat) {
      lastHeartbeat = current;
      emit(context, options.heartbeatType, options.heartbeatMessage(result.value), {
        elapsedMs: current - context.startedAt
      });
    }
    await context.sleep(Math.min(delay, context.deadline - current));
    delay = Math.min(context.policy.pollingMs.maximum, delay * 2);
  }
}

async function waitForReadiness(context) {
  return poll(context, {
    heartbeatType: "sync-pr:waiting",
    heartbeatMessage: (entries) =>
      `Waiting for sync pull requests: ${entries
        .filter((entry) => entry.status === "pending")
        .map((entry) => `${entry.target.role} (${entry.pending.join(", ")})`)
        .join("; ")}.`,
    check: async () => {
      const entries = await collectAll(context);
      return {
        done: entries.every((entry) => entry.status !== "pending"),
        value: entries
      };
    },
    timeout: (entries) =>
      failure(context, "Sync pull requests did not become ready in time.", {
        code: "SYNC_PR_MERGE_TIMEOUT",
        instructions: [
          "Open the pending pull requests and inspect checks, approvals, and branch protection.",
          "Do not force-push sync branches."
        ],
        evidence: {
          pending: entries
            .filter((entry) => entry.status === "pending")
            .map(
              (entry) =>
                `${entry.target.role}: ${entry.pending.join(", ")} ${entry.pr?.url ?? ""}`.trim()
            )
        }
      })
  });
}

async function refreshPullRequest(context, entry) {
  const pullRequests = await listPullRequests(context, entry.target);
  return pullRequests.find((pr) => pr.number === entry.pr.number) ?? null;
}

async function verifyLanding(context, entry) {
  const target = entry.target;
  return poll(context, {
    heartbeatType: "sync-pr:landing",
    heartbeatMessage: () =>
      `Waiting for ${target.role} merge to land on ${target.branch}.`,
    check: async () => {
      const pr = await refreshPullRequest(context, entry);
      if (!pr || pr.state !== "MERGED" || !pr.mergeCommitSha) {
        return { done: false, value: { pr } };
      }
      const branchShas = await remoteBranchShas(context, [target.branch]);
      const targetSha = branchShas.get(target.branch);
      if (targetSha === null) {
        return { done: false, value: { pr, targetSha } };
      }
      await fetchBranches(context, branchShas);
      if (!(await isAncestor(context, pr.mergeCommitSha, targetSha))) {
        return { done: false, value: { pr, targetSha } };
      }
      const targetState = await inspectCommit(context, target, targetSha);
      if (!targetState.satisfied) {
        throw failure(
          context,
          `Merged ${target.role} target does not satisfy the release state.`,
          {
            code: "SYNC_PR_LANDING_MISMATCH",
            instructions: [
              `Open the merged pull request and inspect the target branch: ${pr.url ?? "URL unavailable"}.`,
              "Check whether another commit changed canonical files or deployment identity after the merge.",
              "Do not force-push the target or sync branch."
            ],
            evidence: pullRequestEvidence(target, pr, {
              targetSha,
              mergeCommitSha: pr.mergeCommitSha,
              problems: (targetState.problems ?? []).map(
                (problem) => `${problem.code}: ${problem.message}`
              )
            })
          }
        );
      }
      return {
        done: true,
        value: {
          ...entry,
          pr,
          targetSha,
          targetState,
          status: "merged",
          pending: []
        }
      };
    },
    timeout: (value) =>
      failure(context, `Merge for ${target.role} did not land in time.`, {
        code: "SYNC_PR_MERGE_TIMEOUT",
        instructions: [
          `Open the pull request and check merge queue or branch protection state: ${value.pr?.url ?? entry.pr.url ?? "URL unavailable"}.`,
          "Do not force-push the target or sync branch."
        ],
        evidence: pullRequestEvidence(target, value.pr ?? entry.pr, {
          targetSha: value.targetSha ?? entry.targetSha
        })
      })
  });
}

async function assertRemainingSnapshot(context, entries, startIndex) {
  const remaining = entries.slice(startIndex);
  const branchShas = await remoteBranchShas(
    context,
    remaining.map((entry) => entry.target.branch)
  );
  for (const entry of remaining) {
    const currentSha = branchShas.get(entry.target.branch);
    if (currentSha !== entry.targetSha) {
      throw failure(
        context,
        `Target branch ${entry.target.branch} changed after sync pull requests were validated.`,
        {
          code: "SYNC_TARGET_CHANGED",
          instructions: [
            "Inspect the target branch change manually.",
            "Rerunning the release command will revalidate all remaining sync pull requests before merging.",
            "Do not force-push target or sync branches."
          ],
          evidence: targetEvidence(entry.target, {
            expectedTargetSha: entry.targetSha,
            currentTargetSha: currentSha
          })
        }
      );
    }
  }
}

function summarizeEntry(entry) {
  return Object.freeze({
    role: entry.target.role,
    branch: entry.target.branch,
    syncBranch: entry.target.syncBranch,
    status: entry.status,
    targetSha: entry.targetSha,
    pullRequest: entry.pr
      ? Object.freeze({
          number: entry.pr.number,
          url: entry.pr.url,
          state: entry.pr.state,
          headSha: entry.pr.headSha,
          mergeCommitSha: entry.pr.mergeCommitSha
        })
      : null,
    targetState: entry.targetState
  });
}

export async function mergeSyncPullRequests(options = {}) {
  const context = validateContext(options);
  const entries = await waitForReadiness(context);
  emit(
    context,
    "sync-pr:ready",
    "All sync pull requests validated; merging sequentially.",
    {
      targets: entries.map(
        (entry) => `${entry.target.role}:${entry.status}`
      )
    }
  );

  for (let index = 0; index < entries.length; index += 1) {
    let entry = entries[index];
    if (entry.status !== "ready") {
      continue;
    }
    await assertRemainingSnapshot(context, entries, index);
    const refreshed = await refreshPullRequest(context, entry);
    if (!refreshed) {
      throw failure(
        context,
        `Sync pull request for ${entry.target.role} disappeared before merge.`,
        {
          code: "SYNC_PR_NOT_FOUND",
          stage: "workflow",
          instructions: ["Inspect sync pull requests manually, then rerun."],
          evidence: pullRequestEvidence(entry.target, entry.pr)
        }
      );
    }
    if (refreshed.state === "MERGED") {
      entries[index] = await verifyLanding(context, { ...entry, pr: refreshed });
      continue;
    }
    if (
      refreshed.state !== "OPEN" ||
      refreshed.headSha !== entry.pr.headSha ||
      refreshed.baseSha !== entry.targetSha
    ) {
      throw failure(
        context,
        `Sync pull request for ${entry.target.role} changed before merge.`,
        {
          code: "SYNC_PR_CHANGED",
          instructions: [
            `Inspect the pull request manually: ${refreshed.url ?? "URL unavailable"}.`,
            "Rerunning the release command will revalidate it before merging.",
            "Do not force-push the sync branch."
          ],
          evidence: pullRequestEvidence(entry.target, refreshed, {
            expectedHeadSha: entry.pr.headSha,
            expectedBaseSha: entry.targetSha
          })
        }
      );
    }
    const assessment = assessPullRequest(
      context,
      entry.target,
      refreshed,
      entry.targetSha
    );
    if (assessment.pending.length > 0) {
      throw failure(
        context,
        `Sync pull request for ${entry.target.role} is no longer ready.`,
        {
          code: "SYNC_PR_NOT_READY",
          instructions: [
            `Inspect checks and branch protection manually: ${refreshed.url ?? "URL unavailable"}.`,
            "Rerunning the release command will wait for readiness again."
          ],
          evidence: pullRequestEvidence(entry.target, refreshed, {
            pending: assessment.pending
          })
        }
      );
    }
    entry = { ...entry, pr: refreshed };
    emit(
      context,
      "sync-pr:merging",
      `Merging sync pull request #${entry.pr.number} for ${entry.target.role}.`,
      pullRequestEvidence(entry.target, entry.pr)
    );
    try {
      await command(
        context,
        "gh",
        [
          "pr",
          "merge",
          String(entry.pr.number),
          "--repo",
          context.repository,
          "--merge",
          "--match-head-commit",
          entry.pr.headSha
        ],
        `merge sync pull request for ${entry.target.role}`,
        { evidence: pullRequestEvidence(entry.target, entry.pr) }
      );
    } catch (error) {
      const afterFailure = await refreshPullRequest(context, entry).catch(() => null);
      if (!afterFailure || afterFailure.state !== "MERGED") {
        throw error;
      }
      entry = { ...entry, pr: afterFailure };
    }
    const landed = await verifyLanding(context, entry);
    entries[index] = landed;
    context.stateChanged.push(
      `sync pull request #${landed.pr.number} merged for ${landed.target.role}`
    );
    emit(
      context,
      "sync-pr:merged",
      `Merged and verified ${landed.target.role} on ${landed.target.branch}.`,
      pullRequestEvidence(landed.target, landed.pr, {
        targetSha: landed.targetSha,
        mergeCommitSha: landed.pr.mergeCommitSha
      })
    );
  }

  return Object.freeze({
    targets: Object.freeze(entries.map(summarizeEntry)),
    stateChanged: Object.freeze([...context.stateChanged])
  });
}
