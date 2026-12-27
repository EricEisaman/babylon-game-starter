import { assertDeploymentBranchesMatchConfig } from "./args.mjs";
import { validateDeploymentConfig } from "./config.mjs";
import { targetIdentity } from "./deployment-identity.mjs";
import {
  classifySourceSync,
  missingTargets,
  selectTag,
  sourceBranchError
} from "./git-state.mjs";
import { ReleaseFailure } from "./output.mjs";
import { POLICY, syncBranchName } from "./policy.mjs";
import { pagesBasePath, RepositoryError } from "./repository.mjs";

function planFailure(message, options = {}) {
  return new ReleaseFailure({
    stage: options.stage ?? "preflight",
    code: options.code ?? "PLAN_INVALID",
    message,
    instructions: options.instructions ?? [
      "Fix the release preflight state, then rerun the same release command."
    ],
    evidence: options.evidence ?? {},
    cause: options.cause
  });
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function requireRecord(value, label) {
  if (!isRecord(value)) {
    throw planFailure(`${label} is required.`, {
      code: "PLAN_INPUT_INVALID",
      evidence: { input: label }
    });
  }
  return value;
}

function normalizeSha(value, label) {
  if (
    typeof value !== "string" ||
    !(/^[0-9a-f]{40}$/i.test(value) || /^[0-9a-f]{64}$/i.test(value))
  ) {
    throw planFailure(`${label} must be a full commit SHA.`, {
      code: "PLAN_INPUT_INVALID",
      evidence: { input: label }
    });
  }
  return value.toLowerCase();
}

function remoteBranchSha(remoteBranches, branch) {
  if (!Object.hasOwn(remoteBranches, branch)) {
    return null;
  }
  return normalizeSha(remoteBranches[branch], `Remote branch ${branch}`);
}

function validateArgs(args) {
  requireRecord(args, "Release arguments");
  if (args.mode !== "release" || args.help === true) {
    throw planFailure("Release plan requires release mode.", {
      code: "RELEASE_MODE_INVALID",
      instructions: [
        "Use the unlock flow for --unlock, or rerun without --unlock and " +
          "--help to build a release plan."
      ],
      evidence: { mode: String(args.mode), help: args.help === true }
    });
  }
  for (const field of ["dryRun", "yes", "json"]) {
    if (typeof args[field] !== "boolean") {
      throw planFailure(`Release argument ${field} must be boolean.`, {
        code: "PLAN_INPUT_INVALID",
        evidence: { input: field }
      });
    }
  }
  if (
    typeof args.remote !== "string" ||
    args.remote.length > 100 ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(args.remote)
  ) {
    throw planFailure("Release remote must be a safe git remote name.", {
      code: "PLAN_INPUT_INVALID",
      evidence: { remote: String(args.remote) }
    });
  }
  if (args.tag !== null && typeof args.tag !== "string") {
    throw planFailure("Release tag must be a string or null.", {
      code: "PLAN_INPUT_INVALID",
      evidence: { input: "tag" }
    });
  }
  return args;
}

function validateRepository(repository) {
  requireRecord(repository, "Repository identity");
  const { owner, repo, slug } = repository;
  if (
    typeof owner !== "string" ||
    typeof repo !== "string" ||
    slug !== `${owner}/${repo}`
  ) {
    throw planFailure("Repository identity slug does not match owner/repo.", {
      code: "REPOSITORY_INVALID",
      instructions: [
        "Run inside a clone whose selected remote identifies the GitHub " +
          "repository, then rerun the same release command."
      ],
      evidence: { slug: String(slug) }
    });
  }

  let computedBasePath;
  try {
    computedBasePath = pagesBasePath(owner, repo);
  } catch (error) {
    if (!(error instanceof RepositoryError)) {
      throw error;
    }
    throw planFailure("Repository identity is invalid.", {
      code: "REPOSITORY_INVALID",
      instructions: [
        "Run inside a clone whose selected remote identifies the GitHub " +
          "repository, then rerun the same release command."
      ],
      evidence: { slug },
      cause: error
    });
  }

  if (repository.host !== undefined && repository.host !== "github.com") {
    throw planFailure("Repository remote host must be github.com.", {
      code: "REPOSITORY_INVALID",
      evidence: { host: String(repository.host), slug }
    });
  }
  if (
    repository.pagesBasePath !== undefined &&
    repository.pagesBasePath !== computedBasePath
  ) {
    throw planFailure("Repository Pages basePath does not match the repo.", {
      code: "REPOSITORY_INVALID",
      evidence: {
        slug,
        pagesBasePath: String(repository.pagesBasePath),
        expectedBasePath: computedBasePath
      }
    });
  }
  const isUserSite = computedBasePath === "/";
  if (
    repository.isUserSite !== undefined &&
    repository.isUserSite !== isUserSite
  ) {
    throw planFailure("Repository user-site flag does not match the repo.", {
      code: "REPOSITORY_INVALID",
      evidence: { slug, isUserSite: String(repository.isUserSite) }
    });
  }

  return Object.freeze({
    host: repository.host ?? "github.com",
    owner,
    repo,
    slug,
    httpsUrl: repository.httpsUrl ?? `https://github.com/${slug}`,
    isUserSite,
    pagesBasePath: computedBasePath
  });
}

function validateSource(source, config) {
  requireRecord(source, "Source branch state");
  if (source.branch === null || source.branch === "") {
    throw planFailure("Source branch is detached.", {
      code: "SOURCE_BRANCH_DETACHED",
      instructions: [
        "Check out a named source branch that is not a deployment target.",
        "Rerun the same release command."
      ]
    });
  }
  const branchError = sourceBranchError(source.branch, config);
  if (branchError !== null) {
    throw planFailure(branchError, {
      code: "SOURCE_BRANCH_INVALID",
      instructions: [
        "Check out a named source branch that is not a deployment target " +
          "or generated sync branch.",
        "Rerun the same release command."
      ],
      evidence: { branch: String(source.branch) }
    });
  }
  return {
    branch: source.branch,
    sha: normalizeSha(source.sha, "Source HEAD")
  };
}

function validateAncestry(sourceAncestry) {
  const ancestry = sourceAncestry ?? {};
  requireRecord(ancestry, "Source ancestry state");
  const remoteIsAncestor = ancestry.remoteIsAncestor ?? false;
  const headIsAncestor = ancestry.headIsAncestor ?? false;
  if (
    typeof remoteIsAncestor !== "boolean" ||
    typeof headIsAncestor !== "boolean"
  ) {
    throw planFailure("Source ancestry flags must be boolean.", {
      code: "PLAN_INPUT_INVALID",
      evidence: { input: "sourceAncestry" }
    });
  }
  if (remoteIsAncestor && headIsAncestor) {
    throw planFailure("Source ancestry flags are inconsistent.", {
      code: "SOURCE_ANCESTRY_INVALID",
      instructions: [
        "Fetch the remote again and rerun the same release command."
      ]
    });
  }
  return { remoteIsAncestor, headIsAncestor };
}

export function confirmationDecision(options = {}) {
  requireRecord(options, "Confirmation options");
  const dryRun = options.dryRun ?? false;
  const yes = options.yes ?? false;
  const interactive = options.interactive ?? false;
  for (const [field, value] of Object.entries({ dryRun, yes, interactive })) {
    if (typeof value !== "boolean") {
      throw planFailure(`Confirmation option ${field} must be boolean.`, {
        code: "CONFIRMATION_INVALID",
        evidence: { input: field }
      });
    }
  }
  if (dryRun) {
    return Object.freeze({ required: false, allowed: true, reason: "dry-run" });
  }
  if (yes) {
    return Object.freeze({ required: false, allowed: true, reason: "yes-flag" });
  }
  if (interactive) {
    return Object.freeze({
      required: true,
      allowed: true,
      reason: "interactive"
    });
  }
  return Object.freeze({
    required: true,
    allowed: false,
    reason: "non-interactive"
  });
}

export function assertConfirmationAllowed(plan) {
  const decision = plan?.confirmation ?? plan;
  if (decision?.allowed === true) {
    return true;
  }
  if (decision?.reason === "non-interactive") {
    throw planFailure(
      "Release confirmation is required, but this run is non-interactive.",
      {
        code: "CONFIRMATION_REQUIRED",
        instructions: [
          "Review the release plan.",
          "Rerun interactively to confirm the locked plan, or add --yes " +
            "for agent or CI execution."
        ],
        evidence: { dryRun: plan?.dryRun ?? false, reason: decision.reason }
      }
    );
  }
  throw planFailure("Release confirmation decision is invalid.", {
    code: "CONFIRMATION_INVALID"
  });
}

export function buildReleasePlan(options, policy = POLICY) {
  requireRecord(options, "Release plan options");
  const args = validateArgs(options.args);
  const config = validateDeploymentConfig(options.config, policy);
  assertDeploymentBranchesMatchConfig(args.deploymentBranches, config);
  const repository = validateRepository(options.repository);
  const source = validateSource(options.source, config);
  const remoteBranches = requireRecord(
    options.remoteBranches,
    "Remote branch state"
  );
  const remoteTags = options.remoteTags ?? {};
  requireRecord(remoteTags, "Remote tag state");
  const ancestry = validateAncestry(options.sourceAncestry);

  const missing = missingTargets(config, remoteBranches);
  if (missing.mainMissing) {
    throw planFailure(
      `Main target branch ${config.targets.main.branch} does not exist ` +
        `on remote ${args.remote}.`,
      {
        code: "MAIN_TARGET_MISSING",
        instructions: [
          "Create and push the main target branch manually, or fix " +
            ".github/deployment-targets.json.",
          "Rerun the same release command."
        ],
        evidence: {
          role: "main",
          branch: config.targets.main.branch,
          remote: args.remote,
          repository: repository.slug
        }
      }
    );
  }

  const sourceRemoteSha = remoteBranchSha(remoteBranches, source.branch);
  const sourceSync = classifySourceSync({
    headSha: source.sha,
    remoteSha: sourceRemoteSha,
    remoteIsAncestor: ancestry.remoteIsAncestor,
    headIsAncestor: ancestry.headIsAncestor
  });
  if (sourceSync.action === "fail") {
    throw planFailure(
      `Source branch ${source.branch} is ${sourceSync.reason} relative ` +
        `to remote ${args.remote}.`,
      {
        stage: "source",
        code:
          sourceSync.reason === "behind"
            ? "SOURCE_BEHIND"
            : "SOURCE_DIVERGED",
        instructions:
          sourceSync.reason === "behind"
            ? [
                "Update the local source branch from the remote manually.",
                "Rerun the same release command; the release script will " +
                  "not force push."
              ]
            : [
                "Resolve the source branch divergence manually.",
                "Rerun the same release command; do not force push the " +
                  "source branch."
              ],
        evidence: {
          branch: source.branch,
          remote: args.remote,
          headSha: source.sha,
          remoteSha: sourceRemoteSha,
          reason: sourceSync.reason
        }
      }
    );
  }

  const tagSelection = selectTag({
    branch: source.branch,
    headSha: source.sha,
    existingTags: remoteTags,
    explicitTag: args.tag
  });

  const targets = Object.keys(policy.roles)
    .filter((role) => Object.hasOwn(config.targets, role))
    .map((role) => {
      const target = config.targets[role];
      const identity = targetIdentity(
        { role, branch: target.branch, repository },
        policy
      );
      const remoteSha = remoteBranchSha(remoteBranches, target.branch);
      const isMissing = remoteSha === null;
      return Object.freeze({
        role,
        branch: target.branch,
        provider: identity.provider,
        host: identity.host,
        type: identity.type,
        basePath: identity.basePath,
        preserveSettings: identity.preserveSettings,
        urls: Object.freeze([...(target.urls ?? [])]),
        deployWorkflow: target.deployWorkflow ?? null,
        syncBranch: syncBranchName(role, tagSelection.tag, policy),
        remoteSha,
        missing: isMissing,
        bootstrap: role !== "main" && isMissing
      });
    });

  const confirmation = confirmationDecision({
    dryRun: args.dryRun,
    yes: args.yes,
    interactive: options.interactive ?? false
  });

  return Object.freeze({
    schemaVersion: policy.jsonSchemaVersion,
    mode: "release",
    dryRun: args.dryRun,
    yes: args.yes,
    json: args.json,
    repository,
    remote: args.remote,
    source: Object.freeze({
      branch: source.branch,
      sha: source.sha,
      remoteSha: sourceRemoteSha,
      action: sourceSync.action,
      reason: sourceSync.reason
    }),
    tag: tagSelection.tag,
    tagReused: tagSelection.reused,
    tagNumber: tagSelection.number,
    lockRef: policy.lockRef,
    configPath: policy.configPath,
    targets: Object.freeze(targets),
    smokeUrls: Object.freeze(targets.flatMap((target) => target.urls)),
    confirmation
  });
}
