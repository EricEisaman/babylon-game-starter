import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { branchNameError } from "./config.mjs";
import {
  DECLARATION_FILES,
  SETTINGS_FILE,
  settingsDeclarationText,
  withSettingsIdentity
} from "./deployment-identity.mjs";
import { ReleaseFailure } from "./output.mjs";
import { assertPolicy, POLICY } from "./policy.mjs";
import {
  parseRemoteBranchRefs,
  parseRemoteTagRefs,
  RepositoryError
} from "./repository.mjs";

const SHA_PATTERN = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;
const BOOTSTRAP_MAIN_REF = "refs/release-feature/bootstrap-main";

function publishFailure(message, options = {}) {
  return new ReleaseFailure({
    stage: "source",
    code: options.code ?? "SOURCE_PUBLISH_FAILED",
    message,
    instructions: options.instructions ?? [
      "Inspect the remote source, target, and tag state.",
      "Rerun the same release command; do not force push."
    ],
    evidence: options.evidence ?? {},
    stateChanged: [...(options.stateChanged ?? [])],
    cause: options.cause
  });
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validateSha(value, label, stateChanged = []) {
  if (typeof value !== "string" || !SHA_PATTERN.test(value)) {
    throw publishFailure(`${label} must be a full commit SHA.`, {
      code: "SOURCE_INPUT_INVALID",
      evidence: { input: label },
      stateChanged
    });
  }
  return value.toLowerCase();
}

function validatePlan(plan) {
  if (
    !isRecord(plan) ||
    typeof plan.remote !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(plan.remote) ||
    !isRecord(plan.repository) ||
    !/^[^/\s]+\/[^/\s]+$/.test(plan.repository.slug ?? "") ||
    !isRecord(plan.source) ||
    branchNameError(plan.source.branch) !== null ||
    !["none", "push"].includes(plan.source.action) ||
    branchNameError(plan.tag) !== null ||
    !Array.isArray(plan.targets) ||
    plan.targets.length === 0
  ) {
    throw publishFailure("Release plan is invalid for source publishing.", {
      code: "SOURCE_INPUT_INVALID"
    });
  }
  validateSha(plan.source.sha, "Source commit");

  const roles = new Set();
  const branches = new Set();
  for (const target of plan.targets) {
    if (
      !isRecord(target) ||
      typeof target.role !== "string" ||
      roles.has(target.role) ||
      branchNameError(target.branch) !== null ||
      branches.has(target.branch) ||
      typeof target.host !== "string" ||
      typeof target.type !== "string" ||
      typeof target.basePath !== "string"
    ) {
      throw publishFailure("Release plan targets are invalid.", {
        code: "SOURCE_INPUT_INVALID"
      });
    }
    roles.add(target.role);
    branches.add(target.branch);
    if (target.remoteSha !== null) {
      validateSha(target.remoteSha, `Remote branch ${target.branch}`);
    }
    if (target.role !== "main" && target.missing === true && target.bootstrap !== true) {
      throw publishFailure("Missing deployment target is not marked for bootstrap.", {
        code: "SOURCE_INPUT_INVALID",
        evidence: { role: target.role, branch: target.branch }
      });
    }
  }
  const main = plan.targets.find((target) => target.role === "main");
  if (!main || main.remoteSha === null) {
    throw publishFailure("Main target branch must exist before publishing.", {
      code: "MAIN_TARGET_MISSING",
      instructions: [
        "Create and push the main target branch manually, or fix the deployment target configuration.",
        "Rerun the same release command."
      ],
      evidence: { branch: main?.branch ?? null, remote: plan.remote }
    });
  }
  return main;
}

function validateOperator(operator) {
  if (!isRecord(operator) || !/^[A-Za-z0-9-]+$/.test(operator.login ?? "")) {
    throw publishFailure("Release operator login is required.", {
      code: "SOURCE_INPUT_INVALID"
    });
  }
}

function validateGitIdentity(gitIdentity) {
  if (
    !isRecord(gitIdentity) ||
    typeof gitIdentity.name !== "string" ||
    gitIdentity.name.trim() === "" ||
    /[<>\r\n]/.test(gitIdentity.name) ||
    typeof gitIdentity.email !== "string" ||
    !/^[^@\s<>]+@[^@\s<>]+$/.test(gitIdentity.email)
  ) {
    throw publishFailure("Git author identity is required.", {
      code: "SOURCE_INPUT_INVALID"
    });
  }
}

function releaseDate(now) {
  const value = typeof now === "function" ? now() : now ?? new Date();
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw publishFailure("Release publish time is invalid.", {
      code: "SOURCE_INPUT_INVALID"
    });
  }
  return date;
}

async function remoteBranchSha(context, branch, stateChanged) {
  const result = await context.run(
    "git",
    ["ls-remote", context.plan.remote, `refs/heads/${branch}`],
    { cwd: context.cwd }
  );
  try {
    const branches = parseRemoteBranchRefs(result.stdout);
    return branches[branch] ?? null;
  } catch (error) {
    if (error instanceof RepositoryError) {
      throw publishFailure("Remote branch state could not be parsed.", {
        code: "REMOTE_STATE_INVALID",
        evidence: { branch, remote: context.plan.remote },
        stateChanged,
        cause: error
      });
    }
    throw error;
  }
}

async function remoteTag(context, stateChanged) {
  const tag = context.plan.tag;
  const result = await context.run(
    "git",
    [
      "ls-remote",
      context.plan.remote,
      `refs/tags/${tag}`,
      `refs/tags/${tag}^{}`
    ],
    { cwd: context.cwd }
  );
  try {
    const tags = parseRemoteTagRefs(result.stdout);
    return tags[tag] ?? null;
  } catch (error) {
    if (error instanceof RepositoryError) {
      throw publishFailure("Remote tag state could not be parsed.", {
        code: "REMOTE_STATE_INVALID",
        evidence: { tag, remote: context.plan.remote },
        stateChanged,
        cause: error
      });
    }
    throw error;
  }
}

function identityEnv(context, extra = {}) {
  const date = context.date.toISOString();
  return {
    ...context.baseEnv,
    ...extra,
    GIT_AUTHOR_NAME: context.gitIdentity.name,
    GIT_AUTHOR_EMAIL: context.gitIdentity.email,
    GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_NAME: context.gitIdentity.name,
    GIT_COMMITTER_EMAIL: context.gitIdentity.email,
    GIT_COMMITTER_DATE: date
  };
}

async function publishSourceBranch(context, stateChanged) {
  const { plan } = context;
  const branch = plan.source.branch;
  const sha = plan.source.sha.toLowerCase();
  let pushed = false;

  if (plan.source.action === "push") {
    try {
      await context.run(
        "git",
        ["push", plan.remote, `${sha}:refs/heads/${branch}`],
        { cwd: context.cwd }
      );
      pushed = true;
    } catch (error) {
      const current = await remoteBranchSha(context, branch, stateChanged);
      if (current !== sha) {
        throw publishFailure(`Source branch ${branch} could not be pushed.`, {
          code: "SOURCE_PUSH_FAILED",
          instructions: [
            "Fetch the remote and resolve the source branch state manually.",
            "Rerun the same release command; do not force push the source branch."
          ],
          evidence: {
            branch,
            remote: plan.remote,
            headSha: sha,
            remoteSha: current
          },
          stateChanged,
          cause: error
        });
      }
      pushed = true;
    }
    stateChanged.push(`source branch ${branch} pushed`);
  }

  const current = await remoteBranchSha(context, branch, stateChanged);
  if (current !== sha) {
    throw publishFailure(`Source branch ${branch} changed on the remote.`, {
      code: "SOURCE_REMOTE_CHANGED",
      instructions: [
        "Inspect the remote source branch before continuing.",
        "Rerun the same release command from the intended source commit."
      ],
      evidence: { branch, remote: plan.remote, headSha: sha, remoteSha: current },
      stateChanged
    });
  }
  return Object.freeze({ branch, sha, remoteSha: current, pushed });
}

function bootstrapMessage(context, target, mainSha) {
  return [
    `Bootstrap ${target.role} deployment branch`,
    "",
    `Repository: ${context.plan.repository.slug}`,
    `Target-Role: ${target.role}`,
    `Target-Branch: ${target.branch}`,
    `Base-Commit: ${mainSha}`,
    `Source-Commit: ${context.plan.source.sha.toLowerCase()}`,
    `Operator: ${context.operator.login}`,
    `Identity-Host: ${target.host}`,
    `Identity-Type: ${target.type}`,
    `Identity-Base-Path: ${target.basePath}`,
    ""
  ].join("\n");
}

async function createBootstrapCommit(context, target, mainSha, stateChanged) {
  let settingsSource;
  try {
    const result = await context.run(
      "git",
      ["show", `${mainSha}:${SETTINGS_FILE}`],
      { cwd: context.cwd }
    );
    settingsSource = result.stdout;
  } catch (error) {
    throw publishFailure(
      `Deployment settings could not be read from the main target.`,
      {
        code: "BOOTSTRAP_SETTINGS_MISSING",
        instructions: [
          `Restore ${SETTINGS_FILE} on the main target branch.`,
          "Rerun the same release command."
        ],
        evidence: { role: target.role, branch: target.branch, mainSha },
        stateChanged,
        cause: error
      }
    );
  }

  let files;
  try {
    files = [
      {
        path: SETTINGS_FILE,
        content: withSettingsIdentity(settingsSource, {
          host: target.host,
          type: target.type,
          basePath: target.basePath
        })
      },
      ...DECLARATION_FILES.map((path) => ({
        path,
        content: settingsDeclarationText(target.host)
      }))
    ];
  } catch (error) {
    throw publishFailure(
      `Deployment identity could not be prepared for ${target.branch}.`,
      {
        code: "BOOTSTRAP_IDENTITY_INVALID",
        instructions: [
          `Restore the canonical identity fields in ${SETTINGS_FILE} on the main target branch.`,
          "Rerun the same release command."
        ],
        evidence: {
          role: target.role,
          branch: target.branch,
          host: target.host,
          type: target.type,
          basePath: target.basePath
        },
        stateChanged,
        cause: error
      }
    );
  }

  const tempDir = await context.makeTempDir();
  try {
    const indexPath = join(tempDir, "index");
    const env = identityEnv(context, { GIT_INDEX_FILE: indexPath });
    await context.run("git", ["read-tree", mainSha], {
      cwd: context.cwd,
      env
    });
    for (const file of files) {
      const blobResult = await context.run(
        "git",
        ["hash-object", "-w", "--stdin"],
        { cwd: context.cwd, env, input: file.content }
      );
      const blobSha = validateSha(
        blobResult.stdout.trim(),
        `Bootstrap blob ${file.path}`,
        stateChanged
      );
      await context.run(
        "git",
        [
          "update-index",
          "--add",
          "--cacheinfo",
          `100644,${blobSha},${file.path}`
        ],
        { cwd: context.cwd, env }
      );
    }
    const treeResult = await context.run("git", ["write-tree"], {
      cwd: context.cwd,
      env
    });
    const treeSha = validateSha(
      treeResult.stdout.trim(),
      "Bootstrap tree",
      stateChanged
    );
    const commitResult = await context.run(
      "git",
      [
        "commit-tree",
        ...(context.gitIdentity.signingEnabled === true ? ["-S"] : []),
        treeSha,
        "-p",
        mainSha,
        "-m",
        bootstrapMessage(context, target, mainSha)
      ],
      { cwd: context.cwd, env: identityEnv(context) }
    );
    return validateSha(
      commitResult.stdout.trim(),
      "Bootstrap commit",
      stateChanged
    );
  } finally {
    await context.removeTempDir(tempDir);
  }
}

async function bootstrapTargets(context, mainTarget, stateChanged) {
  const missing = context.plan.targets.filter(
    (target) => target.bootstrap === true
  );
  const bootstrapped = [];
  if (missing.length === 0) {
    return bootstrapped;
  }

  const mainSha = mainTarget.remoteSha.toLowerCase();
  try {
    await context.run(
      "git",
      [
        "fetch",
        "--no-tags",
        context.plan.remote,
        `+refs/heads/${mainTarget.branch}:${BOOTSTRAP_MAIN_REF}`
      ],
      { cwd: context.cwd }
    );
  } catch (error) {
    throw publishFailure("Main target branch could not be fetched for bootstrap.", {
      code: "BOOTSTRAP_FETCH_FAILED",
      evidence: {
        branch: mainTarget.branch,
        remote: context.plan.remote,
        mainSha
      },
      stateChanged,
      cause: error
    });
  }

  for (const target of missing) {
    const existing = await remoteBranchSha(context, target.branch, stateChanged);
    if (existing !== null) {
      throw publishFailure(
        `Deployment branch ${target.branch} appeared before bootstrap.`,
        {
          code: "BOOTSTRAP_RACE",
          instructions: [
            "Inspect the existing deployment branch identity manually.",
            "Rerun the same release command; the existing branch will not be overwritten."
          ],
          evidence: {
            role: target.role,
            branch: target.branch,
            remoteSha: existing
          },
          stateChanged
        }
      );
    }

    const commitSha = await createBootstrapCommit(
      context,
      target,
      mainSha,
      stateChanged
    );
    try {
      await context.run(
        "git",
        ["push", context.plan.remote, `${commitSha}:refs/heads/${target.branch}`],
        { cwd: context.cwd }
      );
    } catch (error) {
      const current = await remoteBranchSha(context, target.branch, stateChanged);
      if (current !== commitSha) {
        throw publishFailure(
          `Deployment branch ${target.branch} could not be bootstrapped.`,
          {
            code: current === null ? "BOOTSTRAP_PUSH_FAILED" : "BOOTSTRAP_RACE",
            instructions: [
              "Check push access and branch protection for the deployment branch.",
              "Inspect any existing deployment branch identity manually.",
              "Rerun the same release command; do not force push the deployment branch."
            ],
            evidence: {
              role: target.role,
              branch: target.branch,
              bootstrapSha: commitSha,
              remoteSha: current
            },
            stateChanged,
            cause: error
          }
        );
      }
    }

    const current = await remoteBranchSha(context, target.branch, stateChanged);
    if (current !== commitSha) {
      throw publishFailure(
        `Deployment branch ${target.branch} changed after bootstrap.`,
        {
          code: "BOOTSTRAP_VERIFY_FAILED",
          evidence: {
            role: target.role,
            branch: target.branch,
            bootstrapSha: commitSha,
            remoteSha: current
          },
          stateChanged
        }
      );
    }
    stateChanged.push(`deployment branch ${target.branch} bootstrapped`);
    bootstrapped.push(
      Object.freeze({
        role: target.role,
        branch: target.branch,
        sha: commitSha,
        parentSha: mainSha
      })
    );
  }
  return bootstrapped;
}

function tagMessage(context) {
  const targets = context.plan.targets
    .map((target) => `${target.role}=${target.branch}`)
    .join(",");
  return [
    `Release ${context.plan.tag}`,
    "",
    `Repository: ${context.plan.repository.slug}`,
    `Source-Branch: ${context.plan.source.branch}`,
    `Source-Commit: ${context.plan.source.sha.toLowerCase()}`,
    `Operator: ${context.operator.login}`,
    `Targets: ${targets}`,
    ""
  ].join("\n");
}

async function createTagObject(context, stateChanged) {
  const { plan, gitIdentity } = context;
  const message = tagMessage(context);

  if (gitIdentity.signingEnabled === true) {
    let localTagExists = false;
    try {
      await context.run(
        "git",
        ["rev-parse", "--verify", "--quiet", `refs/tags/${plan.tag}^{commit}`],
        { cwd: context.cwd }
      );
      localTagExists = true;
    } catch {
      localTagExists = false;
    }
    if (localTagExists) {
      throw publishFailure(`Local tag ${plan.tag} already exists.`, {
        code: "TAG_LOCAL_EXISTS",
        instructions: [
          "Inspect the local tag manually.",
          "Delete the local tag only if it is not the intended release tag, or choose a different --tag value.",
          "Rerun the same release command."
        ],
        evidence: { tag: plan.tag },
        stateChanged
      });
    }

    let created = false;
    try {
      await context.run(
        "git",
        ["tag", "-s", "-m", message, plan.tag, plan.source.sha],
        { cwd: context.cwd, env: identityEnv(context) }
      );
      created = true;
      const result = await context.run(
        "git",
        ["rev-parse", `refs/tags/${plan.tag}`],
        { cwd: context.cwd }
      );
      return validateSha(result.stdout.trim(), "Tag object", stateChanged);
    } catch (error) {
      if (error instanceof ReleaseFailure) {
        throw error;
      }
      throw publishFailure(`Signed tag ${plan.tag} could not be created.`, {
        code: "TAG_CREATE_FAILED",
        instructions: [
          "Check the configured signing key and signing program.",
          "Rerun the same release command."
        ],
        evidence: { tag: plan.tag },
        stateChanged,
        cause: error
      });
    } finally {
      if (created) {
        try {
          await context.run("git", ["tag", "-d", plan.tag], {
            cwd: context.cwd
          });
        } catch {
          // The remote tag is authoritative; a local cleanup failure is not
          // a reason to fail an otherwise verified release tag.
        }
      }
    }
  }

  const timestamp = Math.floor(context.date.getTime() / 1000);
  const input = [
    `object ${plan.source.sha.toLowerCase()}`,
    "type commit",
    `tag ${plan.tag}`,
    `tagger ${gitIdentity.name} <${gitIdentity.email}> ${timestamp} +0000`,
    "",
    message
  ].join("\n");
  try {
    const result = await context.run("git", ["mktag"], {
      cwd: context.cwd,
      input
    });
    return validateSha(result.stdout.trim(), "Tag object", stateChanged);
  } catch (error) {
    if (error instanceof ReleaseFailure) {
      throw error;
    }
    throw publishFailure(`Annotated tag ${plan.tag} could not be created.`, {
      code: "TAG_CREATE_FAILED",
      evidence: { tag: plan.tag },
      stateChanged,
      cause: error
    });
  }
}

async function publishTag(context, stateChanged) {
  const { plan } = context;
  const sourceSha = plan.source.sha.toLowerCase();
  const existing = await remoteTag(context, stateChanged);

  if (existing !== null) {
    const peeledSha = (existing.peeledSha ?? existing.sha).toLowerCase();
    if (peeledSha !== sourceSha) {
      throw publishFailure(`Tag ${plan.tag} already exists at a different commit.`, {
        code: "TAG_EXISTS_ELSEWHERE",
        instructions: [
          "Choose a different --tag value.",
          "Do not move or recreate the existing tag."
        ],
        evidence: {
          tag: plan.tag,
          existingCommit: peeledSha,
          headCommit: sourceSha
        },
        stateChanged
      });
    }
    return Object.freeze({
      name: plan.tag,
      sha: existing.sha.toLowerCase(),
      commitSha: sourceSha,
      reused: true,
      pushed: false
    });
  }

  if (plan.tagReused === true) {
    throw publishFailure(`Tag ${plan.tag} disappeared after preflight.`, {
      code: "TAG_MISSING_SINCE_PREFLIGHT",
      instructions: [
        "Inspect the remote tag state manually.",
        "Rerun the same release command."
      ],
      evidence: { tag: plan.tag, remote: plan.remote },
      stateChanged
    });
  }

  const tagSha = await createTagObject(context, stateChanged);
  let pushed = false;
  try {
    await context.run(
      "git",
      ["push", plan.remote, `${tagSha}:refs/tags/${plan.tag}`],
      { cwd: context.cwd }
    );
    pushed = true;
  } catch (error) {
    const current = await remoteTag(context, stateChanged);
    const peeledSha = current
      ? (current.peeledSha ?? current.sha).toLowerCase()
      : null;
    if (peeledSha !== sourceSha) {
      throw publishFailure(`Tag ${plan.tag} could not be pushed.`, {
        code: "TAG_PUSH_FAILED",
        instructions: [
          "Check push access and tag protection rules.",
          "Inspect the remote tag state manually.",
          "Rerun the same release command; do not move an existing tag."
        ],
        evidence: {
          tag: plan.tag,
          remote: plan.remote,
          tagSha,
          existingCommit: peeledSha
        },
        stateChanged,
        cause: error
      });
    }
    pushed = true;
  }

  const current = await remoteTag(context, stateChanged);
  const peeledSha = current
    ? (current.peeledSha ?? current.sha).toLowerCase()
    : null;
  if (peeledSha !== sourceSha) {
    throw publishFailure(`Tag ${plan.tag} could not be verified on the remote.`, {
      code: "TAG_VERIFY_FAILED",
      evidence: {
        tag: plan.tag,
        remote: plan.remote,
        tagSha,
        existingCommit: peeledSha
      },
      stateChanged
    });
  }
  if (pushed) {
    stateChanged.push(`tag ${plan.tag} pushed`);
  }
  return Object.freeze({
    name: plan.tag,
    sha: current.sha.toLowerCase(),
    commitSha: sourceSha,
    reused: false,
    pushed
  });
}

export async function publishReleaseSource(options = {}) {
  const policy = options.policy ?? POLICY;
  assertPolicy(policy);
  if (typeof options.run !== "function") {
    throw new TypeError("Source publishing requires a command runner.");
  }
  const mainTarget = validatePlan(options.plan);
  validateOperator(options.operator);
  validateGitIdentity(options.gitIdentity);

  const context = {
    run: options.run,
    cwd: options.cwd,
    plan: options.plan,
    operator: options.operator,
    gitIdentity: options.gitIdentity,
    date: releaseDate(options.now),
    baseEnv: options.env ?? process.env,
    makeTempDir:
      options.makeTempDir ??
      (() => mkdtemp(join(tmpdir(), "release-feature-bootstrap-"))),
    removeTempDir:
      options.removeTempDir ??
      ((path) => rm(path, { recursive: true, force: true }))
  };
  const stateChanged = [];

  const source = await publishSourceBranch(context, stateChanged);
  const bootstrapped = await bootstrapTargets(context, mainTarget, stateChanged);
  const tag = await publishTag(context, stateChanged);

  const bootstrapByRole = new Map(
    bootstrapped.map((entry) => [entry.role, entry])
  );
  const targets = context.plan.targets.map((target) => {
    const entry = bootstrapByRole.get(target.role);
    return Object.freeze({
      ...target,
      remoteSha: entry ? entry.sha : target.remoteSha,
      missing: false,
      bootstrap: false,
      bootstrapped: Boolean(entry)
    });
  });

  return Object.freeze({
    source,
    bootstrapped: Object.freeze(bootstrapped),
    targets: Object.freeze(targets),
    tag,
    stateChanged: Object.freeze([...stateChanged])
  });
}
