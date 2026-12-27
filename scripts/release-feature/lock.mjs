import { ReleaseFailure } from "./output.mjs";
import { assertPolicy, POLICY } from "./policy.mjs";
import { summarizeCommandOutput } from "./runner.mjs";

const INSPECT_REF = "refs/release-feature/lock-inspect";
const SHA_PATTERN = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;

function lockFailure(message, options = {}) {
  return new ReleaseFailure({
    stage: options.stage ?? "lock",
    code: options.code ?? "LOCK_FAILED",
    message,
    instructions: options.instructions ?? [
      "Inspect the release lock state, then rerun the same command."
    ],
    evidence: options.evidence ?? {},
    stateChanged: options.stateChanged ?? [],
    cause: options.cause
  });
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validateRun(run) {
  if (typeof run !== "function") {
    throw new TypeError("Lock operations require a command runner.");
  }
}

function validateRemote(remote) {
  if (
    typeof remote !== "string" ||
    remote.length > 100 ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(remote)
  ) {
    throw lockFailure("Release remote must be a safe git remote name.", {
      code: "REMOTE_INVALID",
      evidence: { remote: String(remote) }
    });
  }
}

function validateSha(value, label) {
  if (typeof value !== "string" || !SHA_PATTERN.test(value)) {
    throw lockFailure(`${label} must be a full commit SHA.`, {
      code: "LOCK_INPUT_INVALID",
      evidence: { input: label }
    });
  }
  return value.toLowerCase();
}

function validatePlan(plan) {
  if (
    !isRecord(plan) ||
    typeof plan.tag !== "string" ||
    plan.tag === "" ||
    /\s/.test(plan.tag) ||
    !isRecord(plan.repository) ||
    typeof plan.repository.slug !== "string" ||
    !/^[^/\s]+\/[^/\s]+$/.test(plan.repository.slug) ||
    !isRecord(plan.source) ||
    typeof plan.source.branch !== "string" ||
    plan.source.branch === "" ||
    !Array.isArray(plan.targets) ||
    plan.targets.length === 0
  ) {
    throw lockFailure("Release plan is required to acquire the lock.", {
      code: "LOCK_INPUT_INVALID"
    });
  }
  validateSha(plan.source.sha, "Source commit");
  for (const target of plan.targets) {
    if (
      !isRecord(target) ||
      typeof target.role !== "string" ||
      typeof target.branch !== "string" ||
      target.branch.includes(",") ||
      target.branch.includes("=")
    ) {
      throw lockFailure("Release plan targets are invalid for the lock.", {
        code: "LOCK_INPUT_INVALID"
      });
    }
  }
}

function validateOperator(operator) {
  if (!isRecord(operator) || !/^[A-Za-z0-9-]+$/.test(operator.login ?? "")) {
    throw lockFailure("Release operator login is required for the lock.", {
      code: "LOCK_INPUT_INVALID"
    });
  }
}

function validateGitIdentity(gitIdentity) {
  if (
    !isRecord(gitIdentity) ||
    typeof gitIdentity.name !== "string" ||
    gitIdentity.name.trim() === "" ||
    typeof gitIdentity.email !== "string" ||
    !/^[^@\s]+@[^@\s]+$/.test(gitIdentity.email)
  ) {
    throw lockFailure("Git author identity is required for the lock.", {
      code: "LOCK_INPUT_INVALID"
    });
  }
}

export function parseRemoteLockRef(text, policy = POLICY) {
  if (typeof text !== "string") {
    throw lockFailure("Release lock state was not text.", {
      code: "LOCK_STATE_INVALID"
    });
  }
  const lines = text.split(/\r?\n/).filter((line) => line !== "");
  if (lines.length === 0) {
    return Object.freeze({ ref: policy.lockRef, sha: null, held: false });
  }
  if (lines.length !== 1) {
    throw lockFailure("Release lock state had multiple refs.", {
      code: "LOCK_STATE_INVALID",
      evidence: { ref: policy.lockRef, lines: lines.length }
    });
  }
  const match = new RegExp(
    `^([0-9a-f]{40}|[0-9a-f]{64})\t${policy.lockRef.replaceAll("/", "\\/")}$`,
    "i"
  ).exec(lines[0]);
  if (!match) {
    throw lockFailure("Release lock state could not be parsed.", {
      code: "LOCK_STATE_INVALID",
      evidence: { ref: policy.lockRef }
    });
  }
  return Object.freeze({
    ref: policy.lockRef,
    sha: match[1].toLowerCase(),
    held: true
  });
}

export function lockMatchesPlan(metadata, plan, operatorLogin) {
  return Boolean(
    isRecord(metadata) &&
      isRecord(plan) &&
      metadata.tag === plan.tag &&
      metadata.repository === plan.repository?.slug &&
      metadata.sourceBranch === plan.source?.branch &&
      metadata.sourceCommit === plan.source?.sha?.toLowerCase() &&
      metadata.operator === operatorLogin &&
      Array.isArray(metadata.targets) &&
      Array.isArray(plan.targets) &&
      metadata.targets.length === plan.targets.length &&
      metadata.targets.every(
        (target, index) =>
          target.role === plan.targets[index].role &&
          target.branch === plan.targets[index].branch
      )
  );
}

function startedAtText(now) {
  const value = typeof now === "function" ? now() : now ?? new Date();
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw lockFailure("Release lock start time is invalid.", {
      code: "LOCK_INPUT_INVALID"
    });
  }
  return date.toISOString();
}

export function formatLockMessage(options) {
  const { plan, operator } = options ?? {};
  validatePlan(plan);
  validateOperator(operator);
  const startedAt = startedAtText(options.startedAt);
  const targets = plan.targets
    .map((target) => `${target.role}=${target.branch}`)
    .join(",");
  return [
    `Release lock: ${plan.tag}`,
    "",
    `Repository: ${plan.repository.slug}`,
    `Source-Branch: ${plan.source.branch}`,
    `Source-Commit: ${plan.source.sha.toLowerCase()}`,
    `Operator: ${operator.login}`,
    `Started-At: ${startedAt}`,
    `Targets: ${targets}`,
    ""
  ].join("\n");
}

export function parseLockMessage(text) {
  const fail = () => {
    throw lockFailure("Release lock metadata could not be parsed.", {
      code: "LOCK_METADATA_INVALID",
      instructions: [
        "Inspect the lock commit manually before using the explicit " +
          "unlock flow."
      ]
    });
  };
  if (typeof text !== "string") {
    fail();
  }
  const lines = text.trimEnd().split(/\r?\n/);
  const first = /^Release lock: (\S+)$/.exec(lines[0] ?? "");
  if (!first) {
    fail();
  }
  const fields = new Map();
  for (const line of lines.slice(1)) {
    if (line === "") {
      continue;
    }
    const match = /^([A-Za-z-]+): (.+)$/.exec(line);
    if (!match || fields.has(match[1])) {
      fail();
    }
    fields.set(match[1], match[2]);
  }
  const repository = fields.get("Repository");
  const sourceBranch = fields.get("Source-Branch");
  const sourceCommit = fields.get("Source-Commit");
  const operator = fields.get("Operator");
  const startedAt = fields.get("Started-At");
  const targetsText = fields.get("Targets");
  if (
    !/^[^/\s]+\/[^/\s]+$/.test(repository ?? "") ||
    !sourceBranch ||
    !SHA_PATTERN.test(sourceCommit ?? "") ||
    !/^[A-Za-z0-9-]+$/.test(operator ?? "") ||
    Number.isNaN(new Date(startedAt).getTime()) ||
    !targetsText
  ) {
    fail();
  }
  const targets = targetsText.split(",").map((entry) => {
    const equals = entry.indexOf("=");
    if (equals <= 0 || equals === entry.length - 1) {
      fail();
    }
    return Object.freeze({
      role: entry.slice(0, equals),
      branch: entry.slice(equals + 1)
    });
  });
  return Object.freeze({
    tag: first[1],
    repository,
    sourceBranch,
    sourceCommit: sourceCommit.toLowerCase(),
    operator,
    startedAt: new Date(startedAt).toISOString(),
    targets: Object.freeze(targets)
  });
}

export async function readReleaseLock(options = {}) {
  const policy = options.policy ?? POLICY;
  assertPolicy(policy);
  validateRun(options.run);
  validateRemote(options.remote);
  const result = await options.run(
    "git",
    ["ls-remote", options.remote, policy.lockRef],
    { cwd: options.cwd }
  );
  const lock = parseRemoteLockRef(result.stdout, policy);
  if (!lock.held || options.inspect === false) {
    return Object.freeze({ ...lock, metadata: null, metadataError: null });
  }

  try {
    await options.run(
      "git",
      [
        "fetch",
        "--no-tags",
        options.remote,
        `+${policy.lockRef}:${INSPECT_REF}`
      ],
      { cwd: options.cwd }
    );
    const show = await options.run(
      "git",
      ["show", "-s", "--format=%B", INSPECT_REF],
      { cwd: options.cwd }
    );
    return Object.freeze({
      ...lock,
      metadata: parseLockMessage(show.stdout),
      metadataError: null
    });
  } catch (error) {
    return Object.freeze({
      ...lock,
      metadata: null,
      metadataError: summarizeCommandOutput(error?.message ?? String(error))
    });
  }
}

export async function acquireReleaseLock(options = {}) {
  const policy = options.policy ?? POLICY;
  assertPolicy(policy);
  validateRun(options.run);
  validateRemote(options.remote);
  validatePlan(options.plan);
  validateOperator(options.operator);
  validateGitIdentity(options.gitIdentity);
  const startedAt = startedAtText(options.now);
  const message = formatLockMessage({
    plan: options.plan,
    operator: options.operator,
    startedAt
  });

  const existing = await readReleaseLock({
    run: options.run,
    cwd: options.cwd,
    remote: options.remote,
    policy
  });
  if (existing.held) {
    if (lockMatchesPlan(existing.metadata, options.plan, options.operator.login)) {
      return Object.freeze({
        ...existing,
        held: true,
        recovered: true,
        reclaimed: true,
        tag: options.plan.tag,
        repository: options.plan.repository.slug,
        operator: options.operator.login,
        startedAt: existing.metadata.startedAt
      });
    }
    throw lockFailure("Release lock is already held.", {
      code: "LOCK_HELD",
      instructions: [
        "Inspect the active release before starting another one.",
        "If the lock is abandoned, a maintainer with push access must run " +
          "the explicit unlock flow; do not delete the lock ref manually."
      ],
      evidence: {
        ref: existing.ref,
        sha: existing.sha,
        repository: options.plan.repository.slug,
        tag: options.plan.tag,
        lockTag: existing.metadata?.tag ?? null,
        lockOperator: existing.metadata?.operator ?? null,
        lockSourceCommit: existing.metadata?.sourceCommit ?? null,
        metadataError: existing.metadataError
      }
    });
  }

  const treeResult = await options.run(
    "git",
    ["rev-parse", `${options.plan.source.sha}^{tree}`],
    { cwd: options.cwd }
  );
  const tree = validateSha(treeResult.stdout.trim(), "Source tree");
  const commitArgs = [
    "commit-tree",
    ...(options.gitIdentity.signingEnabled === true ? ["-S"] : []),
    tree,
    "-p",
    options.plan.source.sha,
    "-m",
    message
  ];
  const env = {
    ...(options.env ?? process.env),
    GIT_AUTHOR_NAME: options.gitIdentity.name,
    GIT_AUTHOR_EMAIL: options.gitIdentity.email,
    GIT_AUTHOR_DATE: startedAt,
    GIT_COMMITTER_NAME: options.gitIdentity.name,
    GIT_COMMITTER_EMAIL: options.gitIdentity.email,
    GIT_COMMITTER_DATE: startedAt
  };
  const commitResult = await options.run("git", commitArgs, {
    cwd: options.cwd,
    env
  });
  const lockSha = validateSha(commitResult.stdout.trim(), "Lock commit");

  try {
    await options.run(
      "git",
      ["push", options.remote, `${lockSha}:${policy.lockRef}`],
      { cwd: options.cwd }
    );
  } catch (error) {
    let current = null;
    try {
      current = await readReleaseLock({
        run: options.run,
        cwd: options.cwd,
        remote: options.remote,
        policy
      });
    } catch {
      current = null;
    }
    if (current?.held && current.sha === lockSha) {
      return Object.freeze({
        ref: policy.lockRef,
        sha: lockSha,
        held: true,
        recovered: true,
        reclaimed: false,
        tag: options.plan.tag,
        repository: options.plan.repository.slug,
        operator: options.operator.login,
        startedAt,
        metadata: parseLockMessage(message)
      });
    }
    if (
      current?.held &&
      lockMatchesPlan(current.metadata, options.plan, options.operator.login)
    ) {
      return Object.freeze({
        ...current,
        held: true,
        recovered: true,
        reclaimed: true,
        tag: options.plan.tag,
        repository: options.plan.repository.slug,
        operator: options.operator.login,
        startedAt: current.metadata.startedAt
      });
    }
    if (current?.held) {
      throw lockFailure("Release lock was acquired by another release.", {
        code: "LOCK_HELD_RACE",
        instructions: [
          "Inspect the active release before starting another one.",
          "Do not delete the lock ref manually."
        ],
        evidence: {
          ref: policy.lockRef,
          sha: current.sha,
          repository: options.plan.repository.slug,
          tag: options.plan.tag
        },
        cause: error
      });
    }
    throw lockFailure("Release lock could not be acquired.", {
      code: "LOCK_ACQUIRE_FAILED",
      instructions: [
        "Check push access and ref protection for the lock ref in " +
          "repository settings.",
        "Rerun the same release command."
      ],
      evidence: {
        ref: policy.lockRef,
        repository: options.plan.repository.slug,
        tag: options.plan.tag
      },
      cause: error
    });
  }

  return Object.freeze({
    ref: policy.lockRef,
    sha: lockSha,
    held: true,
    recovered: false,
    reclaimed: false,
    tag: options.plan.tag,
    repository: options.plan.repository.slug,
    operator: options.operator.login,
    startedAt,
    metadata: parseLockMessage(message)
  });
}

export async function deleteReleaseLock(options = {}) {
  const policy = options.policy ?? POLICY;
  assertPolicy(policy);
  validateRun(options.run);
  validateRemote(options.remote);
  const stage = options.stage ?? "lock";
  const expectedSha =
    options.expectedSha === null || options.expectedSha === undefined
      ? null
      : validateSha(options.expectedSha, "Expected lock commit");

  const current = await readReleaseLock({
    run: options.run,
    cwd: options.cwd,
    remote: options.remote,
    policy,
    inspect: false
  });
  if (!current.held) {
    return Object.freeze({
      ref: policy.lockRef,
      sha: null,
      held: false,
      deleted: false,
      alreadyAbsent: true
    });
  }
  if (expectedSha !== null && current.sha !== expectedSha) {
    throw lockFailure("Release lock changed since it was inspected.", {
      stage,
      code: "LOCK_CHANGED_SINCE_INSPECTION",
      instructions: [
        "Inspect the current lock again before deleting it.",
        "Do not delete a lock that changed since inspection."
      ],
      evidence: { ref: policy.lockRef, expectedSha, currentSha: current.sha }
    });
  }

  try {
    await options.run(
      "git",
      [
        "push",
        `--force-with-lease=${policy.lockRef}:${current.sha}`,
        options.remote,
        `:${policy.lockRef}`
      ],
      { cwd: options.cwd }
    );
  } catch (error) {
    let after = null;
    try {
      after = await readReleaseLock({
        run: options.run,
        cwd: options.cwd,
        remote: options.remote,
        policy,
        inspect: false
      });
    } catch {
      after = null;
    }
    if (after && !after.held) {
      return Object.freeze({
        ref: policy.lockRef,
        sha: current.sha,
        held: false,
        deleted: true,
        alreadyAbsent: false,
        recovered: true
      });
    }
    if (after?.held && after.sha !== current.sha) {
      throw lockFailure("Release lock changed while it was being deleted.", {
        stage,
        code: "LOCK_CHANGED_SINCE_INSPECTION",
        instructions: [
          "Inspect the current lock again before deleting it.",
          "Do not delete a lock that changed since inspection."
        ],
        evidence: {
          ref: policy.lockRef,
          expectedSha: current.sha,
          currentSha: after.sha
        },
        cause: error
      });
    }
    throw lockFailure("Release lock could not be deleted.", {
      stage,
      code: "LOCK_DELETE_FAILED",
      instructions: [
        "Check push access and ref protection for the lock ref in " +
          "repository settings.",
        "Rerun the explicit unlock flow if the lock is abandoned."
      ],
      evidence: { ref: policy.lockRef, sha: current.sha },
      cause: error
    });
  }

  return Object.freeze({
    ref: policy.lockRef,
    sha: current.sha,
    held: false,
    deleted: true,
    alreadyAbsent: false,
    recovered: false
  });
}

export async function releaseReleaseLock(options = {}) {
  if (!isRecord(options.lock) || typeof options.lock.sha !== "string") {
    throw lockFailure("Acquired release lock is required for release.", {
      code: "LOCK_INPUT_INVALID"
    });
  }
  return deleteReleaseLock({
    ...options,
    expectedSha: options.lock.sha,
    stage: "lock"
  });
}
