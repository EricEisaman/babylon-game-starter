import { branchNameError } from "./config.mjs";
import {
  CANONICAL_FILES,
  DECLARATION_FILES,
  readSettingsIdentity,
  SETTINGS_FILE,
  settingsDeclarationText
} from "./deployment-identity.mjs";
import { ReleaseFailure } from "./output.mjs";
import { POLICY } from "./policy.mjs";
import { parseRemoteBranchRefs } from "./repository.mjs";

const SHA_PATTERN = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i;
const REMOTE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeSha(value, label) {
  if (typeof value !== "string" || !SHA_PATTERN.test(value)) {
    throw new TypeError(`${label} must be a full Git commit SHA.`);
  }
  return value.toLowerCase();
}

function validateStage(stage) {
  if (!Object.hasOwn(POLICY.exitCodes, stage)) {
    throw new TypeError(`Unknown release stage: ${String(stage)}`);
  }
  return stage;
}

function validateRun(run) {
  if (typeof run !== "function") {
    throw new TypeError("Target state inspection requires a command runner.");
  }
  return run;
}

function validateTarget(target) {
  if (!isRecord(target)) {
    throw new TypeError("Target state inspection requires a target.");
  }
  for (const field of ["role", "branch", "host", "type", "basePath"]) {
    if (typeof target[field] !== "string" || target[field] === "") {
      throw new TypeError(`Target ${field} must be a non-empty string.`);
    }
  }
  const branchError = branchNameError(target.branch);
  if (branchError !== null) {
    throw new TypeError(`Target branch ${branchError}`);
  }
  return target;
}

function targetFailure(message, options = {}) {
  return new ReleaseFailure({
    stage: validateStage(options.stage ?? "merge"),
    code: options.code ?? "TARGET_STATE_INVALID",
    message,
    instructions: options.instructions ?? [
      "Inspect the target branch and sync pull request manually.",
      "Do not force-push the target branch.",
      "Rerun the same release command after repairing the state."
    ],
    evidence: options.evidence ?? {},
    stateChanged: options.stateChanged ?? [],
    cause: options.cause
  });
}

async function runGit(context, args, allowedCodes = [0]) {
  let result;
  try {
    result = await context.run("git", args, {
      cwd: context.cwd,
      check: false
    });
  } catch (error) {
    throw targetFailure("Git target state could not be read.", {
      stage: context.stage,
      code: "TARGET_STATE_UNREADABLE",
      evidence: {
        role: context.target?.role ?? null,
        branch: context.target?.branch ?? null,
        command: `git ${args.join(" ")}`
      },
      stateChanged: context.stateChanged,
      cause: error
    });
  }
  if (!allowedCodes.includes(result.code)) {
    throw targetFailure("Git target state could not be read.", {
      stage: context.stage,
      code: "TARGET_STATE_UNREADABLE",
      evidence: {
        role: context.target?.role ?? null,
        branch: context.target?.branch ?? null,
        command: `git ${args.join(" ")}`,
        exitCode: result.code,
        stderr: result.stderr ?? ""
      },
      stateChanged: context.stateChanged
    });
  }
  return result;
}

export async function refreshRemoteBranches(options = {}) {
  const run = validateRun(options.run);
  const stage = validateStage(options.stage ?? "merge");
  const stateChanged = options.stateChanged ?? [];
  const remote = options.remote;
  if (
    typeof remote !== "string" ||
    remote.length > 100 ||
    !REMOTE_PATTERN.test(remote)
  ) {
    throw targetFailure("Release remote must be a safe git remote name.", {
      stage,
      code: "REMOTE_INVALID",
      evidence: { remote: String(remote) },
      stateChanged
    });
  }
  if (!Array.isArray(options.branches) || options.branches.length === 0) {
    throw new TypeError("Remote branch refresh requires branch names.");
  }
  const branches = [...new Set(options.branches)];
  for (const branch of branches) {
    const branchError =
      typeof branch === "string" ? branchNameError(branch) : "must be text.";
    if (branchError !== null) {
      throw targetFailure(`Remote branch ${branchError}`, {
        stage,
        code: "TARGET_BRANCH_INVALID",
        evidence: { branch: String(branch) },
        stateChanged
      });
    }
  }

  const context = { run, cwd: options.cwd, stage, stateChanged, target: null };
  const listed = await runGit(context, ["ls-remote", "--heads", remote]);
  let remoteBranches;
  try {
    remoteBranches = parseRemoteBranchRefs(listed.stdout);
  } catch (error) {
    throw targetFailure("Remote branch list could not be parsed.", {
      stage,
      code: "REMOTE_BRANCH_LIST_INVALID",
      evidence: { remote },
      stateChanged,
      cause: error
    });
  }

  const existing = branches.filter((branch) =>
    Object.hasOwn(remoteBranches, branch)
  );
  if (existing.length > 0) {
    await runGit(context, [
      "fetch",
      "--no-tags",
      remote,
      ...existing.map(
        (branch) => `+refs/heads/${branch}:refs/remotes/${remote}/${branch}`
      )
    ]);
  }

  return Object.freeze(
    Object.fromEntries(
      branches.map((branch) => [
        branch,
        Object.hasOwn(remoteBranches, branch)
          ? remoteBranches[branch].toLowerCase()
          : null
      ])
    )
  );
}

export async function isAncestor(options = {}) {
  const context = {
    run: validateRun(options.run),
    cwd: options.cwd,
    stage: validateStage(options.stage ?? "merge"),
    stateChanged: options.stateChanged ?? [],
    target: options.target ?? null
  };
  const ancestor = normalizeSha(options.ancestor, "Ancestor commit");
  const descendant = normalizeSha(options.descendant, "Descendant commit");
  const result = await runGit(
    context,
    ["merge-base", "--is-ancestor", ancestor, descendant],
    [0, 1]
  );
  return result.code === 0;
}

async function readCommitFile(context, commitSha, path) {
  const result = await runGit(
    context,
    ["show", `${commitSha}:${path}`],
    [0, 128]
  );
  return result.code === 0 ? result.stdout : null;
}

function normalizeText(text) {
  return text.replaceAll("\r\n", "\n");
}

function problem(code, message, evidence = {}) {
  return Object.freeze({ code, message, evidence: Object.freeze(evidence) });
}

export async function inspectTargetState(options = {}) {
  const target = validateTarget(options.target);
  const stage = validateStage(options.stage ?? "merge");
  const stateChanged = options.stateChanged ?? [];
  const sourceSha = normalizeSha(options.sourceSha, "Source commit");
  const commitSha =
    options.commitSha === null || options.commitSha === undefined
      ? null
      : normalizeSha(options.commitSha, "Target commit");
  const requireSourceAncestor = options.requireSourceAncestor !== false;
  const context = {
    run: validateRun(options.run),
    cwd: options.cwd,
    stage,
    stateChanged,
    target
  };

  if (commitSha === null) {
    const problems = Object.freeze([
      problem(
        "TARGET_BRANCH_MISSING",
        `Target branch ${target.branch} does not exist.`,
        { role: target.role, branch: target.branch }
      )
    ]);
    return Object.freeze({
      role: target.role,
      branch: target.branch,
      commitSha: null,
      sourceSha,
      sourceAncestor: false,
      settingsIdentity: null,
      settingsMatch: false,
      declarationsMatch: false,
      canonicalMatch: false,
      workflowsMatch: false,
      distTracked: false,
      satisfied: false,
      problems
    });
  }

  const problems = [];
  const sourceAncestor = await isAncestor({
    run: context.run,
    cwd: context.cwd,
    ancestor: sourceSha,
    descendant: commitSha,
    stage,
    stateChanged,
    target
  });
  if (requireSourceAncestor && !sourceAncestor) {
    problems.push(
      problem(
        "SOURCE_NOT_ANCESTOR",
        `Target branch ${target.branch} does not contain the source commit.`,
        { role: target.role, branch: target.branch, sourceSha, commitSha }
      )
    );
  }

  const targetSettings = await readCommitFile(context, commitSha, SETTINGS_FILE);
  let settingsIdentity = null;
  let settingsMatch = false;
  if (targetSettings === null) {
    problems.push(
      problem(
        "SETTINGS_IDENTITY_MISMATCH",
        `Target branch ${target.branch} is missing deployment settings.`,
        { role: target.role, branch: target.branch, path: SETTINGS_FILE }
      )
    );
  } else {
    try {
      settingsIdentity = readSettingsIdentity(targetSettings);
    } catch (error) {
      problems.push(
        problem(
          "SETTINGS_IDENTITY_MISMATCH",
          `Target branch ${target.branch} has invalid deployment settings.`,
          {
            role: target.role,
            branch: target.branch,
            path: SETTINGS_FILE,
            reason: error.message
          }
        )
      );
    }
    if (settingsIdentity !== null) {
      settingsMatch =
        settingsIdentity.host === target.host &&
        settingsIdentity.type === target.type &&
        settingsIdentity.basePath === target.basePath;
      if (!settingsMatch) {
        problems.push(
          problem(
            "SETTINGS_IDENTITY_MISMATCH",
            `Target branch ${target.branch} has the wrong deployment identity.`,
            {
              role: target.role,
              branch: target.branch,
              expected: {
                host: target.host,
                type: target.type,
                basePath: target.basePath
              },
              actual: settingsIdentity
            }
          )
        );
      }
    }
  }
  const expectedDeclaration = normalizeText(
    settingsDeclarationText(target.host)
  );
  const declarationMismatches = [];
  for (const declarationFile of DECLARATION_FILES) {
    const actual = await readCommitFile(context, commitSha, declarationFile);
    if (actual === null || normalizeText(actual) !== expectedDeclaration) {
      declarationMismatches.push(declarationFile);
    }
  }
  const declarationsMatch = declarationMismatches.length === 0;
  if (!declarationsMatch) {
    problems.push(
      problem(
        "DECLARATIONS_MISMATCH",
        `Target branch ${target.branch} settings declarations do not match.`,
        {
          role: target.role,
          branch: target.branch,
          files: declarationMismatches,
          host: target.host
        }
      )
    );
  }

  const canonicalDiff = await runGit(
    context,
    ["diff", "--quiet", sourceSha, commitSha, "--", ...CANONICAL_FILES],
    [0, 1]
  );
  const canonicalMatch = canonicalDiff.code === 0;
  if (!canonicalMatch) {
    problems.push(
      problem(
        "CANONICAL_FILES_MISMATCH",
        `Target branch ${target.branch} canonical files differ from source.`,
        { role: target.role, branch: target.branch, files: CANONICAL_FILES }
      )
    );
  }

  const workflowsDiff = await runGit(
    context,
    ["diff", "--quiet", sourceSha, commitSha, "--", ".github/workflows"],
    [0, 1]
  );
  const workflowsMatch = workflowsDiff.code === 0;
  if (!workflowsMatch) {
    problems.push(
      problem(
        "WORKFLOWS_MISMATCH",
        `Target branch ${target.branch} workflows differ from source.`,
        { role: target.role, branch: target.branch, path: ".github/workflows" }
      )
    );
  }

  const distTree = await runGit(context, [
    "ls-tree",
    "-r",
    "--name-only",
    commitSha,
    "--",
    "dist"
  ]);
  const distEntries = distTree.stdout
    .split(/\r?\n/)
    .filter((entry) => entry !== "");
  const distTracked = distEntries.length > 0;
  if (distTracked) {
    problems.push(
      problem(
        "DIST_TRACKED",
        `Target branch ${target.branch} tracks generated dist files.`,
        { role: target.role, branch: target.branch, entries: distEntries }
      )
    );
  }

  const frozenProblems = Object.freeze(problems);
  return Object.freeze({
    role: target.role,
    branch: target.branch,
    commitSha,
    sourceSha,
    sourceAncestor,
    settingsIdentity:
      settingsIdentity === null ? null : Object.freeze({ ...settingsIdentity }),
    settingsMatch,
    declarationsMatch,
    canonicalMatch,
    workflowsMatch,
    distTracked,
    satisfied: frozenProblems.length === 0,
    problems: frozenProblems
  });
}

export async function assertTargetSatisfied(options = {}) {
  const state = await inspectTargetState(options);
  if (state.satisfied) {
    return state;
  }
  throw targetFailure(
    `Target ${state.role} branch ${state.branch} does not contain the locked release state.`,
    {
      stage: options.stage ?? "merge",
      code: "TARGET_NOT_SATISFIED",
      instructions: options.instructions,
      evidence: {
        role: state.role,
        branch: state.branch,
        commitSha: state.commitSha,
        sourceSha: state.sourceSha,
        problems: state.problems.map((entry) => entry.code)
      },
      stateChanged: options.stateChanged ?? []
    }
  );
}
