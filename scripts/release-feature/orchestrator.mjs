import { readFile as fsReadFile } from "node:fs/promises";
import path from "node:path";

import { assertDeploymentBranchesMatchConfig } from "./args.mjs";
import { parseDeploymentConfig } from "./config.mjs";
import { runDeployStage } from "./deploy-stage.mjs";
import {
  acquireReleaseLock,
  deleteReleaseLock,
  readReleaseLock,
  releaseReleaseLock
} from "./lock.mjs";
import { formatPlan, formatSuccess, ReleaseFailure } from "./output.mjs";
import { assertConfirmationAllowed } from "./plan.mjs";
import { assertPolicy, POLICY } from "./policy.mjs";
import { collectPreflight } from "./preflight.mjs";
import { publishReleaseSource } from "./publish.mjs";
import { parseRepositoryRemote, RepositoryError } from "./repository.mjs";
import { createCommandRunner } from "./runner.mjs";
import { runSyncStage } from "./sync-stage.mjs";

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function failure(stage, message, options = {}) {
  return new ReleaseFailure({
    stage,
    code: options.code ?? "ORCHESTRATION_FAILED",
    message,
    instructions: options.instructions ?? [
      "Inspect the release log, fix the state, then rerun the same command."
    ],
    evidence: options.evidence ?? {},
    stateChanged: options.stateChanged ?? [],
    cause: options.cause
  });
}

function validateArgs(args, mode) {
  const stage = mode === "unlock" ? "unlock" : "preflight";
  if (
    !isRecord(args) ||
    args.mode !== mode ||
    args.help === true ||
    !isRecord(args.deploymentBranches) ||
    typeof args.deploymentBranches.main !== "string" ||
    typeof args.remote !== "string" ||
    args.remote === "" ||
    typeof args.dryRun !== "boolean" ||
    typeof args.yes !== "boolean" ||
    typeof args.json !== "boolean"
  ) {
    throw failure(stage, `Orchestrator requires parsed ${mode} arguments.`, {
      code: "ARGUMENT_INVALID",
      instructions: ["Run npm run release:feature -- --help and fix the arguments."]
    });
  }
}

function validateOptionalFunction(options, name) {
  if (options[name] !== undefined && typeof options[name] !== "function") {
    throw new TypeError(`Orchestrator ${name} must be a function.`);
  }
}

function createContext(options, mode) {
  const policy = options.policy ?? POLICY;
  assertPolicy(policy);
  validateArgs(options.args, mode);
  for (const name of [
    "run",
    "emit",
    "prompt",
    "writePlan",
    "writeSuccess",
    "writeText",
    "readFile",
    "statFile",
    "sleep",
    "fetchImpl",
    "collectPreflight",
    "acquireReleaseLock",
    "releaseReleaseLock",
    "publishReleaseSource",
    "runSyncStage",
    "runDeployStage",
    "readReleaseLock",
    "deleteReleaseLock",
    "inspectTargetState",
    "makeTempDir",
    "removeTempDir"
  ]) {
    validateOptionalFunction(options, name);
  }
  if (
    options.log !== undefined &&
    options.log !== null &&
    (typeof options.log.write !== "function" ||
      typeof options.log.flush !== "function")
  ) {
    throw new TypeError("Orchestrator log must provide write and flush.");
  }

  const context = {
    options,
    policy,
    args: options.args,
    mode,
    cwd: options.cwd ?? process.cwd(),
    env: options.env ?? process.env,
    secrets: options.secrets ?? [],
    interactive: options.interactive === true,
    color: options.color === true,
    log: options.log ?? null,
    stage: mode === "unlock" ? "unlock" : "preflight",
    stateChanged: [],
    run: null,
    emit(event, emitOptions = {}) {
      const normalized = {
        ...event,
        stage: event.stage ?? context.stage,
        type: event.type ?? "event",
        message: event.message ?? event.type ?? "event"
      };
      context.log?.write(normalized);
      if (emitOptions.stdout !== false) {
        options.emit?.(normalized);
      }
      return normalized;
    },
    addStateChanged(values = []) {
      for (const value of values) {
        if (
          typeof value === "string" &&
          value !== "" &&
          !context.stateChanged.includes(value)
        ) {
          context.stateChanged.push(value);
        }
      }
    }
  };

  context.run =
    options.run ??
    createCommandRunner({
      cwd: context.cwd,
      env: context.env,
      secrets: context.secrets,
      onEvent: (event) =>
        context.emit(
          { ...event, stage: context.stage },
          { stdout: context.args.json }
        )
    });
  return context;
}

function normalizeFailure(context, error) {
  if (error instanceof ReleaseFailure) {
    const merged = [...context.stateChanged];
    for (const value of error.stateChanged) {
      if (!merged.includes(value)) {
        merged.push(value);
      }
    }
    if (merged.length === error.stateChanged.length) {
      return error;
    }
    return new ReleaseFailure({
      stage: error.stage,
      code: error.code,
      message: error.message,
      instructions: [...error.instructions],
      evidence: { ...error.evidence },
      stateChanged: merged,
      cause: error.cause
    });
  }

  const stage = context.stage;
  if (error?.name === "ArgsError" || error?.name === "ConfigError") {
    return failure(stage, error.message, {
      code: error.code ?? "ARGUMENT_INVALID",
      instructions: [
        "Fix the release arguments or deployment config.",
        "Rerun the same command."
      ],
      evidence: { issues: error.issues ?? [] },
      stateChanged: [...context.stateChanged],
      cause: error
    });
  }
  if (error?.name === "CommandError") {
    return failure(stage, error.message, {
      code: error.code ?? "COMMAND_FAILED",
      instructions: [
        "Inspect the release log and the command output summary.",
        "Fix the command failure, then rerun the same command."
      ],
      evidence: {
        command: error.command ?? null,
        exitCode: error.exitCode ?? null,
        stderr: error.stderrSummary ?? null
      },
      stateChanged: [...context.stateChanged],
      cause: error
    });
  }
  return failure(
    stage,
    `Unexpected release error: ${error?.message ?? String(error)}`,
    {
      code: "UNEXPECTED_ERROR",
      instructions: [
        "Inspect the release log.",
        "Rerun the same release command to resume, or use the explicit " +
          "unlock flow if the lock is abandoned."
      ],
      evidence: { errorName: error?.name ?? typeof error },
      stateChanged: [...context.stateChanged],
      cause: error
    }
  );
}

async function flushLog(context, quiet = false) {
  if (!context.log) {
    return;
  }
  try {
    await context.log.flush();
  } catch (error) {
    if (!quiet) {
      throw error;
    }
  }
}

async function failWith(context, error) {
  const normalized = normalizeFailure(context, error);
  context.emit(
    {
      stage: normalized.stage,
      type: "release:failed",
      message: normalized.message,
      evidence: {
        code: normalized.code,
        exitCode: normalized.exitCode,
        stateChanged: [...normalized.stateChanged],
        ...normalized.evidence
      }
    },
    { stdout: context.args.json }
  );
  await flushLog(context, true);
  throw normalized;
}

async function confirm(context, options) {
  if (typeof context.options.prompt !== "function") {
    throw failure(options.stage, "Release confirmation prompt is unavailable.", {
      code: "CONFIRMATION_REQUIRED",
      instructions: options.instructions,
      evidence: { expected: options.expected }
    });
  }
  const answer = await context.options.prompt(
    `Type ${options.expected} to ${options.label}: `
  );
  if (String(answer).trim() !== options.expected) {
    throw failure(options.stage, "Release confirmation was not completed.", {
      code: "CONFIRMATION_DECLINED",
      instructions: options.instructions,
      evidence: { expected: options.expected },
      stateChanged: [...context.stateChanged]
    });
  }
}

function deploymentBranchPairs(args, plan, policy) {
  const branches = {};
  if (Array.isArray(plan?.targets)) {
    for (const target of plan.targets) {
      branches[target.role] = target.branch;
    }
  } else {
    Object.assign(branches, args.deploymentBranches);
  }
  return Object.keys(policy.roles)
    .filter((role) => Object.hasOwn(branches, role))
    .map((role) => `${role}=${branches[role]}`)
    .join(",");
}

export function buildResumeCommand(args, plan, policy = POLICY) {
  assertPolicy(policy);
  const parts = [
    "npm run release:feature --",
    `--deployment-branches ${deploymentBranchPairs(args, plan, policy)}`
  ];
  if (args.remote !== "origin") {
    parts.push(`--remote ${args.remote}`);
  }
  if (plan?.tag) {
    parts.push(`--tag ${plan.tag}`);
  } else if (args.tag) {
    parts.push(`--tag ${args.tag}`);
  }
  if (args.yes) {
    parts.push("--yes");
  }
  if (args.json) {
    parts.push("--json");
  }
  return parts.join(" ");
}

export function buildUnlockCommand(args, policy = POLICY) {
  assertPolicy(policy);
  const parts = [
    "npm run release:feature --",
    `--deployment-branches ${deploymentBranchPairs(args, null, policy)}`,
    "--unlock"
  ];
  if (args.remote !== "origin") {
    parts.push(`--remote ${args.remote}`);
  }
  if (args.yes) {
    parts.push("--yes");
  }
  if (args.json) {
    parts.push("--json");
  }
  return parts.join(" ");
}

export function formatReleaseHelp(policy = POLICY) {
  assertPolicy(policy);
  return [
    "Release a feature branch to every configured deployment target.",
    "",
    "Usage:",
    "  npm run release:feature -- --deployment-branches main=<branch>[,gh=<branch>][,netlify=<branch>][,render=<branch>] [options]",
    "",
    "Required:",
    "  --deployment-branches <pairs>  Role and branch pairs. Must match",
    `                                 ${policy.configPath} exactly.`,
    "",
    "Options:",
    "  --remote <name>   Git remote to publish to. Default: origin.",
    "  --tag <tag>       Release tag. Default: next tag for the source branch.",
    "  --dry-run         Run preflight and print the locked plan. No remote",
    "                    state changes.",
    "  --yes             Confirm without an interactive prompt. Use for agents",
    "                    and CI after reviewing the plan.",
    "  --json            Emit versioned JSON events on stdout.",
    "  --unlock          Inspect and delete an abandoned release lock.",
    "  --help, -h        Show this help.",
    "",
    "Examples:",
    "  npm run release:feature -- --deployment-branches main=main,gh=gh-pages --dry-run",
    "  npm run release:feature -- --deployment-branches main=main,gh=gh-pages",
    "  npm run release:feature -- --deployment-branches main=main,gh=gh-pages --unlock",
    "",
    "The release lock is held through failures. Rerun the same command to",
    "resume the same release, or use --unlock only for an abandoned lock.",
    ""
  ].join("\n");
}

export async function runReleaseOrchestration(options = {}) {
  const context = createContext(options, "release");
  const { args, policy } = context;

  try {
    context.emit({
      stage: "preflight",
      type: "release:start",
      message: args.dryRun
        ? "Starting dry-run release preflight."
        : "Starting release preflight.",
      evidence: {
        dryRun: args.dryRun,
        remote: args.remote,
        deploymentBranches: args.deploymentBranches,
        requestedTag: args.tag
      }
    });

    const collect = options.collectPreflight ?? collectPreflight;
    const preflight = await collect({
      args,
      run: context.run,
      cwd: context.cwd,
      env: context.env,
      policy,
      interactive: context.interactive,
      readFile: options.readFile,
      statFile: options.statFile,
      nodeVersion: options.nodeVersion,
      runLocalGates: options.runLocalGates
    });
    const plan = preflight?.plan;
    if (!isRecord(plan) || !isRecord(preflight)) {
      throw failure("preflight", "Preflight did not return a release plan.", {
        code: "PREFLIGHT_RESULT_INVALID"
      });
    }

    context.emit(
      {
        stage: "preflight",
        type: "release:plan",
        message: `Release plan ready for ${plan.tag}.`,
        evidence: {
          repository: plan.repository.slug,
          sourceBranch: plan.source.branch,
          sourceSha: plan.source.sha,
          tag: plan.tag,
          dryRun: plan.dryRun,
          lockReclaim: preflight.lock?.reclaim === true,
          targets: plan.targets.map(
            (target) => `${target.role}=${target.branch}`
          ),
          smokeUrls: [...plan.smokeUrls]
        }
      },
      { stdout: args.json }
    );
    context.emit(
      {
        stage: "preflight",
        type: "release:plan-text",
        message: formatPlan(plan)
      },
      { stdout: false }
    );
    if (!args.json) {
      options.writePlan?.(formatPlan(plan, { color: context.color }));
    }

    assertConfirmationAllowed(plan);
    if (plan.confirmation.required) {
      await confirm(context, {
        stage: "preflight",
        expected: plan.tag,
        label: "confirm this locked release plan",
        instructions: [
          "Review the release plan.",
          "Rerun the same release command and type the release tag, or add " +
            "--yes for agent or CI execution."
        ]
      });
    }

    if (args.dryRun) {
      const summary = Object.freeze({
        dryRun: true,
        repository: plan.repository,
        source: plan.source,
        tag: plan.tag,
        targets: plan.targets,
        smokeUrls: plan.smokeUrls,
        stateChanged: Object.freeze([])
      });
      context.emit(
        {
          stage: "preflight",
          type: "release:dry-run-complete",
          message: `Dry run complete for ${plan.tag}. No remote state changed.`,
          evidence: {
            repository: plan.repository.slug,
            tag: plan.tag,
            targets: plan.targets.map((target) => target.role)
          }
        },
        { stdout: args.json }
      );
      context.emit(
        {
          stage: "preflight",
          type: "release:success-text",
          message: formatSuccess(summary)
        },
        { stdout: false }
      );
      if (!args.json) {
        options.writeSuccess?.(formatSuccess(summary, { color: context.color }));
      }
      await flushLog(context);
      return Object.freeze({
        mode: "release",
        dryRun: true,
        plan,
        preflight,
        summary,
        resumeCommand: buildResumeCommand(args, plan, policy),
        stateChanged: Object.freeze([]),
        logPath: context.log?.path ?? null
      });
    }

    const resumeCommand = buildResumeCommand(args, plan, policy);
    const stageEmit = (event) => context.emit(event);
    const nowMs = options.nowMs ?? Date.now;

    context.stage = "lock";
    context.emit({
      stage: "lock",
      type: "lock:start",
      message:
        preflight.lock?.reclaim === true
          ? `Reclaiming the release lock for ${plan.tag}.`
          : `Acquiring the release lock for ${plan.tag}.`,
      evidence: { repository: plan.repository.slug, tag: plan.tag, ref: plan.lockRef }
    });
    const acquire = options.acquireReleaseLock ?? acquireReleaseLock;
    const lock = await acquire({
      run: context.run,
      cwd: preflight.root,
      remote: plan.remote,
      plan,
      operator: preflight.operator,
      gitIdentity: preflight.gitIdentity,
      policy,
      env: context.env,
      now: options.now
    });
    context.addStateChanged([
      lock.reclaimed
        ? `release lock reclaimed at ${lock.ref}`
        : `release lock acquired at ${lock.ref}`
    ]);
    context.emit({
      stage: "lock",
      type: lock.reclaimed ? "lock:reclaimed" : "lock:acquired",
      message: lock.reclaimed
        ? `Release lock reclaimed for ${plan.tag}.`
        : `Release lock acquired for ${plan.tag}.`,
      evidence: { ref: lock.ref, sha: lock.sha, tag: plan.tag }
    });

    context.stage = "source";
    context.emit({
      stage: "source",
      type: "source:start",
      message: `Publishing source branch and tag ${plan.tag}.`,
      evidence: {
        repository: plan.repository.slug,
        sourceBranch: plan.source.branch,
        sourceSha: plan.source.sha,
        tag: plan.tag
      }
    });
    const publish = options.publishReleaseSource ?? publishReleaseSource;
    const published = await publish({
      run: context.run,
      cwd: preflight.root,
      plan,
      operator: preflight.operator,
      gitIdentity: preflight.gitIdentity,
      policy,
      env: context.env,
      now: options.now,
      makeTempDir: options.makeTempDir,
      removeTempDir: options.removeTempDir
    });
    context.addStateChanged(published.stateChanged);
    context.emit({
      stage: "source",
      type: "source:published",
      message: `Source branch and tag ${plan.tag} are published.`,
      evidence: {
        tag: plan.tag,
        tagSha: published.tag?.sha ?? null,
        bootstrapped: (published.bootstrapped ?? []).map((entry) => entry.role)
      }
    });

    context.stage = "workflow";
    context.emit({
      stage: "workflow",
      type: "release:sync-start",
      message: `Syncing deployment branches for ${plan.tag}.`,
      evidence: { repository: plan.repository.slug, tag: plan.tag }
    });
    const sync = options.runSyncStage ?? runSyncStage;
    const synced = await sync({
      run: context.run,
      cwd: preflight.root,
      plan,
      targets: published.targets,
      policy,
      now: nowMs,
      sleep: options.sleep,
      emit: stageEmit,
      resumeCommand,
      stateChanged: [...context.stateChanged],
      inspectTargetState: options.inspectTargetState
    });
    context.addStateChanged(synced.stateChanged);

    context.stage = "deploy";
    context.emit({
      stage: "deploy",
      type: "release:deploy-start",
      message: `Verifying deployments for ${plan.tag}.`,
      evidence: { repository: plan.repository.slug, tag: plan.tag }
    });
    const deploy = options.runDeployStage ?? runDeployStage;
    const deployed = await deploy({
      run: context.run,
      cwd: preflight.root,
      plan,
      targets: synced.targets,
      policy,
      now: nowMs,
      sleep: options.sleep,
      emit: stageEmit,
      resumeCommand,
      stateChanged: [...context.stateChanged],
      fetchImpl: options.fetchImpl,
      requestTimeoutMs: options.requestTimeoutMs
    });
    context.addStateChanged(deployed.stateChanged);

    context.stage = "lock";
    context.emit({
      stage: "lock",
      type: "lock:release-start",
      message: `Releasing the release lock for ${plan.tag}.`,
      evidence: { ref: lock.ref, sha: lock.sha, tag: plan.tag }
    });
    const release = options.releaseReleaseLock ?? releaseReleaseLock;
    const released = await release({
      run: context.run,
      cwd: preflight.root,
      remote: plan.remote,
      lock,
      policy,
      stateChanged: [...context.stateChanged]
    });
    context.addStateChanged([
      released.deleted
        ? `release lock deleted at ${lock.ref}`
        : `release lock already absent at ${lock.ref}`
    ]);
    context.emit({
      stage: "lock",
      type: "lock:released",
      message: `Release lock released for ${plan.tag}.`,
      evidence: { ref: lock.ref, sha: lock.sha, deleted: released.deleted === true }
    });

    const summary = Object.freeze({
      dryRun: false,
      repository: plan.repository,
      source: plan.source,
      tag: plan.tag,
      targets: plan.targets,
      smokeUrls: deployed.smokeUrls,
      deployments: deployed.deployments,
      stateChanged: Object.freeze([...context.stateChanged])
    });
    context.emit(
      {
        stage: "deploy",
        type: "release:success",
        message: `Release complete for ${plan.tag}.`,
        evidence: {
          repository: plan.repository.slug,
          tag: plan.tag,
          smokeUrls: [...deployed.smokeUrls],
          stateChanged: [...context.stateChanged]
        }
      },
      { stdout: args.json }
    );
    context.emit(
      {
        stage: "deploy",
        type: "release:success-text",
        message: formatSuccess(summary)
      },
      { stdout: false }
    );
    if (!args.json) {
      options.writeSuccess?.(formatSuccess(summary, { color: context.color }));
    }
    await flushLog(context);
    return Object.freeze({
      mode: "release",
      dryRun: false,
      plan,
      preflight,
      lock,
      published,
      synced,
      deployed,
      released,
      summary,
      resumeCommand,
      stateChanged: Object.freeze([...context.stateChanged]),
      logPath: context.log?.path ?? null
    });
  } catch (error) {
    return failWith(context, error);
  }
}

export function formatUnlockState(state) {
  const { repository, lock, dryRun } = state;
  const lines = [
    dryRun ? "DRY RUN UNLOCK PLAN" : "UNLOCK PLAN",
    `Repository: ${repository.slug}`,
    `Lock: ${lock.ref}`,
    `Held: ${lock.held ? "yes" : "no"}`
  ];
  if (lock.sha) {
    lines.push(`Lock commit: ${lock.sha}`);
  }
  if (lock.metadata) {
    lines.push(`Tag: ${lock.metadata.tag}`);
    lines.push(`Source: ${lock.metadata.sourceBranch} @ ${lock.metadata.sourceCommit}`);
    lines.push(`Operator: ${lock.metadata.operator}`);
    lines.push(`Started: ${lock.metadata.startedAt}`);
    lines.push(
      `Targets: ${lock.metadata.targets
        .map((target) => `${target.role}=${target.branch}`)
        .join(",")}`
    );
  }
  if (lock.metadataError) {
    lines.push(`Metadata error: ${lock.metadataError}`);
  }
  if (!lock.held) {
    lines.push("No release lock is held. Nothing to delete.");
  }
  return `${lines.join("\n")}\n`;
}

export async function runUnlockOrchestration(options = {}) {
  const context = createContext(options, "unlock");
  const { args, policy } = context;

  try {
    context.emit({
      stage: "unlock",
      type: "unlock:start",
      message: args.dryRun
        ? "Starting dry-run unlock inspection."
        : "Starting unlock inspection.",
      evidence: {
        dryRun: args.dryRun,
        remote: args.remote,
        deploymentBranches: args.deploymentBranches
      }
    });

    const rootResult = await context.run(
      "git",
      ["rev-parse", "--show-toplevel"],
      { cwd: context.cwd }
    );
    const root = rootResult.stdout.trim();
    if (root === "") {
      throw failure("unlock", "Git repository root could not be determined.", {
        code: "REPOSITORY_ROOT_MISSING",
        instructions: ["Run inside the repository clone, then rerun."]
      });
    }

    const readFile = options.readFile ?? fsReadFile;
    const configPath = path.join(root, ...policy.configPath.split("/"));
    let configText;
    try {
      configText = await readFile(configPath, "utf8");
    } catch (error) {
      throw failure(
        "unlock",
        error?.code === "ENOENT"
          ? `Deployment config is missing: ${policy.configPath}.`
          : `Deployment config could not be read: ${policy.configPath}.`,
        {
          code: error?.code === "ENOENT" ? "CONFIG_MISSING" : "CONFIG_READ_FAILED",
          instructions: [
            "Run npm run setup:maintainer to create the deployment config, or " +
              "restore the committed config.",
            "Rerun the same unlock command."
          ],
          evidence: { path: policy.configPath },
          cause: error
        }
      );
    }
    const config = parseDeploymentConfig(configText, policy);
    assertDeploymentBranchesMatchConfig(args.deploymentBranches, config);

    const remoteUrl = (
      await context.run("git", ["remote", "get-url", args.remote], { cwd: root })
    ).stdout.trim();
    let repository;
    try {
      repository = parseRepositoryRemote(remoteUrl);
    } catch (error) {
      if (!(error instanceof RepositoryError)) {
        throw error;
      }
      throw failure(
        "unlock",
        `Remote ${args.remote} does not identify a GitHub repository.`,
        {
          code: "REMOTE_INVALID",
          instructions: [
            `Set remote ${args.remote} to the GitHub repository URL for this clone.`,
            "Rerun the same unlock command."
          ],
          evidence: { remote: args.remote },
          cause: error
        }
      );
    }

    const readLock = options.readReleaseLock ?? readReleaseLock;
    const lock = await readLock({
      run: context.run,
      cwd: root,
      remote: args.remote,
      policy
    });
    context.emit(
      {
        stage: "unlock",
        type: "unlock:inspected",
        message: lock.held
          ? `Release lock is held at ${lock.ref}.`
          : "No release lock is held.",
        evidence: {
          repository: repository.slug,
          ref: lock.ref,
          sha: lock.sha,
          held: lock.held,
          metadata: lock.metadata ?? null,
          metadataError: lock.metadataError ?? null,
          dryRun: args.dryRun
        }
      },
      { stdout: args.json }
    );
    const stateText = formatUnlockState({ repository, lock, dryRun: args.dryRun });
    context.emit(
      { stage: "unlock", type: "unlock:plan-text", message: stateText },
      { stdout: false }
    );
    if (!args.json) {
      options.writeText?.(stateText);
    }

    if (!lock.held || args.dryRun) {
      context.emit(
        {
          stage: "unlock",
          type: lock.held ? "unlock:dry-run-complete" : "unlock:no-lock",
          message: lock.held
            ? "Dry run complete. The release lock was not deleted."
            : "No release lock is held. Nothing was deleted.",
          evidence: { repository: repository.slug, ref: lock.ref, sha: lock.sha }
        },
        { stdout: args.json }
      );
      await flushLog(context);
      return Object.freeze({
        mode: "unlock",
        dryRun: args.dryRun,
        root,
        config,
        repository,
        lock,
        deleted: false,
        alreadyAbsent: !lock.held,
        unlockCommand: buildUnlockCommand(args, policy),
        stateChanged: Object.freeze([]),
        logPath: context.log?.path ?? null
      });
    }

    if (!args.yes) {
      if (!context.interactive) {
        throw failure(
          "unlock",
          "Unlock confirmation is required, but this run is non-interactive.",
          {
            code: "CONFIRMATION_REQUIRED",
            instructions: [
              "Review the lock metadata.",
              "Rerun interactively to confirm, or add --yes for agent or CI " +
                "execution."
            ],
            evidence: { ref: lock.ref, sha: lock.sha }
          }
        );
      }
      await confirm(context, {
        stage: "unlock",
        expected: "UNLOCK",
        label: "delete this release lock",
        instructions: [
          "Review the lock metadata.",
          "Rerun the same unlock command and type UNLOCK, or add --yes for " +
            "agent or CI execution."
        ]
      });
    }

    const deleteLock = options.deleteReleaseLock ?? deleteReleaseLock;
    const deleted = await deleteLock({
      run: context.run,
      cwd: root,
      remote: args.remote,
      expectedSha: lock.sha,
      stage: "unlock",
      policy,
      stateChanged: [...context.stateChanged]
    });
    context.addStateChanged([
      deleted.deleted
        ? `release lock deleted at ${lock.ref}`
        : `release lock already absent at ${lock.ref}`
    ]);
    context.emit(
      {
        stage: "unlock",
        type: "unlock:success",
        message: `Release lock deleted at ${lock.ref}.`,
        evidence: {
          repository: repository.slug,
          ref: lock.ref,
          sha: lock.sha,
          deleted: deleted.deleted === true
        }
      },
      { stdout: args.json }
    );
    if (!args.json) {
      options.writeText?.(
        `RELEASE LOCK DELETED\nRepository: ${repository.slug}\nLock: ${lock.ref}\n`
      );
    }
    await flushLog(context);
    return Object.freeze({
      mode: "unlock",
      dryRun: false,
      root,
      config,
      repository,
      lock,
      deleted: deleted.deleted === true,
      alreadyAbsent: deleted.alreadyAbsent === true,
      unlockCommand: buildUnlockCommand(args, policy),
      stateChanged: Object.freeze([...context.stateChanged]),
      logPath: context.log?.path ?? null
    });
  } catch (error) {
    return failWith(context, error);
  }
}

export async function runOrchestration(options = {}) {
  if (options.args?.mode === "unlock") {
    return runUnlockOrchestration(options);
  }
  return runReleaseOrchestration(options);
}
