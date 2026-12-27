import { branchNameError } from "./config.mjs";
import { ReleaseFailure } from "./output.mjs";
import { slugifyTag } from "./policy.mjs";

export function parseGitStatusZ(text) {
  if (typeof text !== "string") {
    throw new ReleaseFailure({
      stage: "preflight",
      code: "GIT_STATUS_INVALID",
      message: "Git status output was not text.",
      instructions: ["Run git status manually and fix the repository state."]
    });
  }
  const fields = text.split("\0").filter((field) => field !== "");
  const entries = [];
  for (let index = 0; index < fields.length; index += 1) {
    const field = fields[index];
    if (field.length < 4 || field[2] !== " ") {
      throw new ReleaseFailure({
        stage: "preflight",
        code: "GIT_STATUS_INVALID",
        message: "Git status output could not be parsed.",
        instructions: ["Run git status manually and fix the repository state."]
      });
    }
    const indexStatus = field[0];
    const worktreeStatus = field[1];
    const entry = {
      status: `${indexStatus}${worktreeStatus}`,
      index: indexStatus,
      worktree: worktreeStatus,
      path: field.slice(3),
      originalPath: null
    };
    if (indexStatus === "R" || indexStatus === "C" || worktreeStatus === "R" || worktreeStatus === "C") {
      index += 1;
      entry.originalPath = fields[index] ?? null;
      if (entry.originalPath === null) {
        throw new ReleaseFailure({
          stage: "preflight",
          code: "GIT_STATUS_INVALID",
          message: "Git rename status was missing its original path.",
          instructions: ["Run git status manually and fix the repository state."]
        });
      }
    }
    entries.push(Object.freeze(entry));
  }

  const unmergedStatuses = new Set(["DD", "AU", "UD", "UA", "DU", "AA", "UU"]);
  return Object.freeze({
    clean: entries.every((entry) => entry.status === "!!"),
    entries: Object.freeze(entries),
    untracked: Object.freeze(
      entries.filter((entry) => entry.status === "??").map((entry) => entry.path)
    ),
    staged: Object.freeze(
      entries
        .filter((entry) => ![" ", "?", "!"].includes(entry.index))
        .map((entry) => entry.path)
    ),
    unstaged: Object.freeze(
      entries
        .filter((entry) => ![" ", "?", "!"].includes(entry.worktree))
        .map((entry) => entry.path)
    ),
    unmerged: Object.freeze(
      entries
        .filter((entry) => unmergedStatuses.has(entry.status))
        .map((entry) => entry.path)
    )
  });
}

export function parseHeadRef(text) {
  const branch = String(text ?? "").trim();
  return branch === "" ? null : branch;
}

export function sourceBranchError(branch, config) {
  const branchError = branchNameError(branch);
  if (branchError !== null) {
    return `Source branch ${branchError}`;
  }
  for (const [role, target] of Object.entries(config.targets)) {
    if (branch === target.branch) {
      return `Source branch must not be the ${role} target branch.`;
    }
  }
  return null;
}

export function classifySourceSync(options) {
  const { headSha, remoteSha, remoteIsAncestor, headIsAncestor } = options;
  if (!remoteSha) {
    return Object.freeze({ action: "push", reason: "absent" });
  }
  if (headSha === remoteSha) {
    return Object.freeze({ action: "none", reason: "equal" });
  }
  if (remoteIsAncestor === true) {
    return Object.freeze({ action: "push", reason: "fast-forward" });
  }
  if (headIsAncestor === true) {
    return Object.freeze({ action: "fail", reason: "behind" });
  }
  return Object.freeze({ action: "fail", reason: "diverged" });
}

export function missingTargets(config, remoteBranches) {
  const deployment = [];
  for (const [role, target] of Object.entries(config.targets)) {
    if (role !== "main" && !Object.hasOwn(remoteBranches, target.branch)) {
      deployment.push(Object.freeze({ role, branch: target.branch }));
    }
  }
  return Object.freeze({
    mainMissing: !Object.hasOwn(remoteBranches, config.targets.main.branch),
    deployment: Object.freeze(deployment)
  });
}

function tagCommitSha(value) {
  if (typeof value === "string") {
    return value;
  }
  return value?.peeledSha ?? value?.sha ?? null;
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function derivedTagPrefix(branch) {
  const rest = branch.startsWith("feature/") ? branch.slice("feature/".length) : branch;
  return `feature/${slugifyTag(rest)}-`;
}

export function selectTag(options) {
  const { branch, headSha, existingTags = {}, explicitTag = null } = options;
  if (explicitTag !== null) {
    const tagError = branchNameError(explicitTag);
    if (tagError !== null) {
      throw new ReleaseFailure({
        stage: "source",
        code: "TAG_INVALID",
        message: `Explicit tag ${tagError}`,
        instructions: ["Choose a safe tag name and rerun."]
      });
    }
    if (Object.hasOwn(existingTags, explicitTag)) {
      if (tagCommitSha(existingTags[explicitTag]) === headSha) {
        return Object.freeze({ tag: explicitTag, reused: true, number: null });
      }
      throw new ReleaseFailure({
        stage: "source",
        code: "TAG_EXISTS_ELSEWHERE",
        message: `Tag ${explicitTag} already exists at a different commit.`,
        evidence: {
          tag: explicitTag,
          existingCommit: tagCommitSha(existingTags[explicitTag]),
          headCommit: headSha
        },
        instructions: [
          "Choose a different --tag value.",
          "Do not move or recreate the existing tag."
        ]
      });
    }
    return Object.freeze({ tag: explicitTag, reused: false, number: null });
  }

  const prefix = derivedTagPrefix(branch);
  const pattern = new RegExp(`^${escapeRegExp(prefix)}(\\d+)$`);
  let maximum = 0;
  let reusable = null;
  for (const [tag, value] of Object.entries(existingTags)) {
    const match = pattern.exec(tag);
    if (!match) {
      continue;
    }
    const number = Number(match[1]);
    if (!Number.isSafeInteger(number) || number < 1) {
      continue;
    }
    maximum = Math.max(maximum, number);
    if (
      tagCommitSha(value) === headSha &&
      (reusable === null || number > reusable.number)
    ) {
      reusable = { tag, number };
    }
  }
  if (reusable !== null) {
    return Object.freeze({ tag: reusable.tag, reused: true, number: reusable.number });
  }
  const number = maximum + 1;
  return Object.freeze({
    tag: `${prefix}${number}`,
    reused: false,
    number
  });
}
