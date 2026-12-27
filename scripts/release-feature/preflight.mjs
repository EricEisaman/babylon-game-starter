import { readFile as fsReadFile, stat as fsStat } from "node:fs/promises";
import path from "node:path";

import { assertDeploymentBranchesMatchConfig } from "./args.mjs";
import { parseDeploymentConfig } from "./config.mjs";
import {
  CANONICAL_FILES,
  DECLARATION_FILES,
  readSettingsIdentity,
  SETTINGS_FILE,
  settingsDeclarationText
} from "./deployment-identity.mjs";
import { parseGitStatusZ, parseHeadRef } from "./git-state.mjs";
import {
  lockMatchesPlan,
  parseRemoteLockRef,
  readReleaseLock
} from "./lock.mjs";

export { parseRemoteLockRef } from "./lock.mjs";
import { ReleaseFailure } from "./output.mjs";
import { buildReleasePlan } from "./plan.mjs";
import { assertPolicy, POLICY, supportsNodeVersion } from "./policy.mjs";
import {
  parseRemoteBranchRefs,
  parseRemoteTagRefs,
  parseRepositoryRemote,
  RepositoryError
} from "./repository.mjs";
import { summarizeCommandOutput } from "./runner.mjs";

function preflightFailure(message, options = {}) {
  return new ReleaseFailure({
    stage: options.stage ?? "preflight",
    code: options.code ?? "PREFLIGHT_FAILED",
    message,
    instructions: options.instructions ?? [
      "Fix the preflight state, then rerun the same release command."
    ],
    evidence: options.evidence ?? {},
    cause: options.cause
  });
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function repoPath(root, relativePath) {
  return path.join(root, ...relativePath.split("/"));
}

function validateArgs(args) {
  if (!isRecord(args) || args.mode !== "release" || args.help === true) {
    throw preflightFailure("Preflight requires release mode.", {
      code: "RELEASE_MODE_INVALID",
      instructions: [
        "Use the unlock flow for --unlock, or rerun without --unlock and " +
          "--help to collect release preflight state."
      ],
      evidence: { mode: String(args?.mode), help: args?.help === true }
    });
  }
  if (
    typeof args.remote !== "string" ||
    args.remote.length > 100 ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(args.remote)
  ) {
    throw preflightFailure("Release remote must be a safe git remote name.", {
      code: "REMOTE_INVALID",
      evidence: { remote: String(args.remote) }
    });
  }
}

async function readRepoFile(readFile, root, relativePath, options) {
  try {
    return await readFile(repoPath(root, relativePath), "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") {
      throw preflightFailure(options.missingMessage, {
        code: options.missingCode,
        instructions: options.missingInstructions,
        evidence: { path: relativePath },
        cause: error
      });
    }
    throw preflightFailure(options.readMessage, {
      code: options.readCode,
      instructions: options.missingInstructions,
      evidence: { path: relativePath },
      cause: error
    });
  }
}

async function assertRepoFile(statFile, root, relativePath, options) {
  let stats;
  try {
    stats = await statFile(repoPath(root, relativePath));
  } catch (error) {
    if (error?.code === "ENOENT") {
      throw preflightFailure(options.missingMessage, {
        code: options.missingCode,
        instructions: options.instructions,
        evidence: { path: relativePath, ...(options.evidence ?? {}) },
        cause: error
      });
    }
    throw preflightFailure(options.readMessage, {
      code: options.readCode,
      instructions: options.instructions,
      evidence: { path: relativePath, ...(options.evidence ?? {}) },
      cause: error
    });
  }
  if (typeof stats?.isFile === "function" && !stats.isFile()) {
    throw preflightFailure(options.missingMessage, {
      code: options.missingCode,
      instructions: options.instructions,
      evidence: { path: relativePath, ...(options.evidence ?? {}) }
    });
  }
}

function dirtyEntries(status) {
  return status.entries
    .filter((entry) => entry.status !== "!!")
    .map((entry) => ({
      status: entry.status,
      path: entry.path,
      originalPath: entry.originalPath
    }));
}

export async function collectPreflight(options = {}) {
  const policy = options.policy ?? POLICY;
  assertPolicy(policy);
  const args = options.args;
  validateArgs(args);
  if (typeof options.run !== "function") {
    throw new TypeError("collectPreflight requires a command runner.");
  }
  const run = options.run;
  const readFile = options.readFile ?? fsReadFile;
  const statFile = options.statFile ?? fsStat;
  const cwd = options.cwd ?? process.cwd();
  const nodeVersion = options.nodeVersion ?? process.version;
  const env = options.env ?? process.env;
  if (!isRecord(env)) {
    throw new TypeError("collectPreflight env must be an object.");
  }

  let nodeSupported;
  try {
    nodeSupported = supportsNodeVersion(nodeVersion, policy);
  } catch (error) {
    throw preflightFailure(`Invalid Node version: ${String(nodeVersion)}.`, {
      code: "NODE_VERSION_INVALID",
      instructions: [`Install Node ${policy.node.engines}, then rerun.`],
      evidence: { nodeVersion: String(nodeVersion), engines: policy.node.engines },
      cause: error
    });
  }
  if (!nodeSupported) {
    throw preflightFailure(
      `Node ${nodeVersion} does not satisfy ${policy.node.engines}.`,
      {
        code: "NODE_UNSUPPORTED",
        instructions: [`Install Node ${policy.node.engines}, then rerun.`],
        evidence: { nodeVersion, engines: policy.node.engines }
      }
    );
  }

  const rootResult = await run("git", ["rev-parse", "--show-toplevel"], { cwd });
  const root = rootResult.stdout.trim();
  if (root === "") {
    throw preflightFailure("Git repository root could not be determined.", {
      code: "REPOSITORY_ROOT_MISSING",
      instructions: ["Run inside the repository clone, then rerun."]
    });
  }

  const configText = await readRepoFile(readFile, root, policy.configPath, {
    missingCode: "CONFIG_MISSING",
    missingMessage: `Deployment config is missing: ${policy.configPath}.`,
    readCode: "CONFIG_READ_FAILED",
    readMessage: `Deployment config could not be read: ${policy.configPath}.`,
    missingInstructions: [
      "Run npm run setup:maintainer to create the deployment config, or " +
        "restore the committed config.",
      "Commit the config on the source branch, then rerun the same release " +
        "command."
    ]
  });
  const config = parseDeploymentConfig(configText, policy);
  assertDeploymentBranchesMatchConfig(args.deploymentBranches, config);

  const statusResult = await run(
    "git",
    ["status", "--porcelain=v1", "-z", "--untracked-files=all"],
    { cwd: root }
  );
  const gitStatus = parseGitStatusZ(statusResult.stdout);
  if (!gitStatus.clean) {
    throw preflightFailure("Working tree is not strictly clean.", {
      code: "WORKTREE_DIRTY",
      instructions: [
        "Commit, stash, or remove every staged, unstaged, unmerged, and " +
          "untracked change.",
        "Rerun the same release command."
      ],
      evidence: { entries: dirtyEntries(gitStatus) }
    });
  }

  const headRefResult = await run(
    "git",
    ["symbolic-ref", "--quiet", "--short", "HEAD"],
    { cwd: root, check: false }
  );
  let sourceBranch;
  if (headRefResult.code === 0) {
    sourceBranch = parseHeadRef(headRefResult.stdout);
  } else if (headRefResult.code === 1) {
    sourceBranch = null;
  } else {
    throw preflightFailure("Source branch could not be read.", {
      code: "HEAD_READ_FAILED",
      instructions: ["Run git status manually, fix HEAD, then rerun."],
      evidence: {
        code: headRefResult.code,
        signal: headRefResult.signal,
        stderr: summarizeCommandOutput(headRefResult.stderr)
      }
    });
  }

  const headResult = await run(
    "git",
    ["rev-parse", "--verify", "HEAD^{commit}"],
    { cwd: root }
  );
  const sourceSha = headResult.stdout.trim().toLowerCase();

  const remoteUrlResult = await run(
    "git",
    ["remote", "get-url", args.remote],
    { cwd: root }
  );
  let repository;
  try {
    repository = parseRepositoryRemote(remoteUrlResult.stdout.trim());
  } catch (error) {
    if (!(error instanceof RepositoryError)) {
      throw error;
    }
    throw preflightFailure(
      `Remote ${args.remote} does not identify a GitHub repository.`,
      {
        code: "REMOTE_INVALID",
        instructions: [
          `Set remote ${args.remote} to the GitHub repository URL for this ` +
            "clone, including renamed forks.",
          "Rerun the same release command."
        ],
        evidence: { remote: args.remote },
        cause: error
      }
    );
  }

  await run(
    "git",
    [
      "fetch",
      "--prune",
      "--no-tags",
      args.remote,
      `+refs/heads/*:refs/remotes/${args.remote}/*`
    ],
    { cwd: root }
  );
  const remoteBranches = parseRemoteBranchRefs(
    (await run("git", ["ls-remote", "--heads", args.remote], { cwd: root }))
      .stdout
  );
  const remoteTags = parseRemoteTagRefs(
    (await run("git", ["ls-remote", "--tags", args.remote], { cwd: root }))
      .stdout
  );
  let lock = parseRemoteLockRef(
    (await run("git", ["ls-remote", args.remote, policy.lockRef], { cwd: root }))
      .stdout,
    policy
  );

  async function isAncestor(ancestor, descendant) {
    const result = await run(
      "git",
      ["merge-base", "--is-ancestor", ancestor, descendant],
      { cwd: root, check: false }
    );
    if (result.code === 0) {
      return true;
    }
    if (result.code === 1) {
      return false;
    }
    throw preflightFailure("Source ancestry could not be determined.", {
      stage: "source",
      code: "ANCESTRY_READ_FAILED",
      instructions: [
        "Fetch the remote again and rerun the same release command."
      ],
      evidence: {
        ancestor,
        descendant,
        code: result.code,
        stderr: summarizeCommandOutput(result.stderr)
      }
    });
  }

  const sourceRemoteSha =
    sourceBranch !== null && Object.hasOwn(remoteBranches, sourceBranch)
      ? remoteBranches[sourceBranch]
      : null;
  const sourceAncestry = Object.freeze(
    sourceRemoteSha !== null && sourceRemoteSha !== sourceSha
      ? {
          remoteIsAncestor: await isAncestor(sourceRemoteSha, sourceSha),
          headIsAncestor: await isAncestor(sourceSha, sourceRemoteSha)
        }
      : { remoteIsAncestor: false, headIsAncestor: false }
  );

  const plan = buildReleasePlan(
    {
      args,
      config,
      repository,
      source: { branch: sourceBranch, sha: sourceSha },
      remoteBranches,
      remoteTags,
      sourceAncestry,
      interactive: options.interactive ?? false
    },
    policy
  );

  const settingsText = await readRepoFile(readFile, root, SETTINGS_FILE, {
    missingCode: "SETTINGS_MISSING",
    missingMessage: `Deployment settings file is missing: ${SETTINGS_FILE}.`,
    readCode: "SETTINGS_READ_FAILED",
    readMessage: `Deployment settings file could not be read: ${SETTINGS_FILE}.`,
    missingInstructions: [
      "Restore the canonical deployment settings file on the source branch.",
      "Commit the fix, then rerun the same release command."
    ]
  });
  const settingsIdentity = readSettingsIdentity(settingsText);
  const mainTarget = plan.targets.find((target) => target.role === "main");
  const expectedSettings = {
    jsdocHost: mainTarget.host,
    host: mainTarget.host,
    type: mainTarget.type,
    basePath: mainTarget.basePath
  };
  if (JSON.stringify(settingsIdentity) !== JSON.stringify(expectedSettings)) {
    throw preflightFailure(
      "Source branch settings identity must match the main target identity.",
      {
        code: "SOURCE_SETTINGS_IDENTITY_MISMATCH",
        instructions: [
          "Restore src/deployment/settings/settings.mjs to the main " +
            "identity on the source branch.",
          "Regenerate the settings declarations, commit, then rerun the " +
            "same release command."
        ],
        evidence: { actual: settingsIdentity, expected: expectedSettings }
      }
    );
  }

  const expectedDeclaration = settingsDeclarationText(mainTarget.host);
  for (const declarationFile of DECLARATION_FILES) {
    const declarationText = await readRepoFile(
      readFile,
      root,
      declarationFile,
      {
        missingCode: "DECLARATION_MISSING",
        missingMessage: `Settings declaration is missing: ${declarationFile}.`,
        readCode: "DECLARATION_READ_FAILED",
        readMessage: `Settings declaration could not be read: ${declarationFile}.`,
        missingInstructions: [
          "Restore the settings declarations for the main identity.",
          "Commit the fix, then rerun the same release command."
        ]
      }
    );
    if (declarationText !== expectedDeclaration) {
      throw preflightFailure(
        `Settings declaration does not match the main identity: ${declarationFile}.`,
        {
          code: "DECLARATION_MISMATCH",
          instructions: [
            "Restore the settings declarations for the main identity.",
            "Commit the fix, then rerun the same release command."
          ],
          evidence: { path: declarationFile, expectedHost: mainTarget.host }
        }
      );
    }
  }

  for (const canonicalFile of CANONICAL_FILES) {
    await assertRepoFile(statFile, root, canonicalFile, {
      missingCode: "CANONICAL_FILE_MISSING",
      missingMessage: `Canonical file is missing: ${canonicalFile}.`,
      readCode: "CANONICAL_FILE_READ_FAILED",
      readMessage: `Canonical file could not be checked: ${canonicalFile}.`,
      instructions: [
        "Restore the canonical file on the source branch.",
        "Commit the fix, then rerun the same release command."
      ]
    });
  }

  for (const target of plan.targets) {
    if (target.deployWorkflow === null) {
      continue;
    }
    const workflowPath = `.github/workflows/${target.deployWorkflow}`;
    await assertRepoFile(statFile, root, workflowPath, {
      missingCode: "DEPLOY_WORKFLOW_MISSING",
      missingMessage: `Deploy workflow is missing: ${workflowPath}.`,
      readCode: "DEPLOY_WORKFLOW_READ_FAILED",
      readMessage: `Deploy workflow could not be checked: ${workflowPath}.`,
      instructions: [
        "Restore the configured deploy workflow or fix deployWorkflow in " +
          ".github/deployment-targets.json.",
        "Commit the fix, then rerun the same release command."
      ],
      evidence: { role: target.role, branch: target.branch }
    });
  }

  async function gitConfig(key) {
    const result = await run("git", ["config", "--get", key], {
      cwd: root,
      check: false
    });
    if (result.code === 0) {
      return result.stdout.trim();
    }
    if (result.code === 1) {
      return null;
    }
    throw preflightFailure(`Git config ${key} could not be read.`, {
      code: "GIT_CONFIG_READ_FAILED",
      instructions: ["Fix the git configuration, then rerun."],
      evidence: {
        key,
        code: result.code,
        stderr: summarizeCommandOutput(result.stderr)
      }
    });
  }

  const gitName = await gitConfig("user.name");
  const gitEmail = await gitConfig("user.email");
  if (!gitName || !gitEmail || !/^[^@\s]+@[^@\s]+$/.test(gitEmail)) {
    throw preflightFailure("Git author identity is not configured.", {
      code: "GIT_IDENTITY_MISSING",
      instructions: [
        "Set git user.name and user.email for this clone or globally.",
        "Rerun the same release command."
      ],
      evidence: { hasName: Boolean(gitName), hasEmail: Boolean(gitEmail) }
    });
  }
  const signingValue = (await gitConfig("commit.gpgsign"))?.toLowerCase();
  const signingEnabled = ["true", "yes", "on", "1"].includes(signingValue);
  const signingKey = await gitConfig("user.signingkey");
  const signingFormat = await gitConfig("gpg.format");
  if (signingEnabled && !signingKey) {
    throw preflightFailure(
      "Git commit signing is enabled but no signing key is configured.",
      {
        code: "GIT_SIGNING_KEY_MISSING",
        instructions: [
          "Configure user.signingkey, or disable commit.gpgsign for this " +
            "clone.",
          "Rerun the same release command."
        ]
      }
    );
  }
  const gitIdentity = Object.freeze({
    name: gitName,
    email: gitEmail,
    signingEnabled,
    signingKeyPresent: Boolean(signingKey),
    signingFormat
  });

  try {
    await run("gh", ["auth", "status", "--hostname", "github.com"], {
      cwd: root
    });
  } catch (error) {
    throw preflightFailure("GitHub CLI authentication is required.", {
      code: "GH_AUTH_REQUIRED",
      instructions: [
        "Run gh auth login --hostname github.com.",
        "Rerun the same release command."
      ],
      evidence: { repository: repository.slug },
      cause: error
    });
  }
  const login = (
    await run("gh", ["api", "user", "--jq", ".login"], { cwd: root })
  ).stdout.trim();
  if (!/^[A-Za-z0-9-]+$/.test(login)) {
    throw preflightFailure("GitHub operator login could not be determined.", {
      code: "GH_USER_INVALID",
      instructions: ["Run gh auth status, fix authentication, then rerun."],
      evidence: { repository: repository.slug }
    });
  }
  const pushAccess = (
    await run(
      "gh",
      ["api", `repos/${repository.slug}`, "--jq", ".permissions.push"],
      { cwd: root }
    )
  ).stdout.trim();
  if (pushAccess !== "true") {
    throw preflightFailure(
      `GitHub operator ${login} does not have push access to ${repository.slug}.`,
      {
        code: "PUSH_ACCESS_REQUIRED",
        instructions: [
          "Use a maintainer account with push access to this repository, " +
            "including renamed forks.",
          "Rerun the same release command."
        ],
        evidence: { repository: repository.slug, login, pushAccess }
      }
    );
  }

  if (lock.held) {
    const inspected = await readReleaseLock({
      run,
      cwd: root,
      remote: args.remote,
      policy
    });
    if (!inspected.held) {
      lock = Object.freeze({ ...inspected, reclaim: false });
    } else if (lockMatchesPlan(inspected.metadata, plan, login)) {
      lock = Object.freeze({ ...inspected, reclaim: true });
    } else {
      throw preflightFailure("Release lock is already held.", {
        stage: "lock",
        code: "LOCK_HELD",
        instructions: [
          "Inspect the active release before starting another one.",
          "If the lock is abandoned, a maintainer with push access must run " +
            "the explicit unlock flow; do not delete the lock ref manually."
        ],
        evidence: {
          ref: inspected.ref,
          sha: inspected.sha,
          repository: repository.slug,
          tag: plan.tag,
          lockTag: inspected.metadata?.tag ?? null,
          lockOperator: inspected.metadata?.operator ?? null,
          lockSourceCommit: inspected.metadata?.sourceCommit ?? null,
          metadataError: inspected.metadataError
        }
      });
    }
  } else {
    lock = Object.freeze({
      ...lock,
      metadata: null,
      metadataError: null,
      reclaim: false
    });
  }

  let pages = null;
  const ghTarget = plan.targets.find((target) => target.role === "gh");
  if (ghTarget) {
    const pagesResult = await run(
      "gh",
      ["api", `repos/${repository.slug}/pages`],
      { cwd: root, check: false }
    );
    const pagesFix = [
      `Open ${repository.httpsUrl}/settings/pages.`,
      "Under Build and deployment, set Source to GitHub Actions.",
      `Ensure the deploy workflow exists on branch ${ghTarget.branch}.`,
      "Rerun the same release command."
    ];
    if (pagesResult.code !== 0) {
      throw preflightFailure("GitHub Pages is not configured for this repo.", {
        code: "PAGES_NOT_CONFIGURED",
        instructions: pagesFix,
        evidence: {
          repository: repository.slug,
          branch: ghTarget.branch,
          code: pagesResult.code,
          stderr: summarizeCommandOutput(pagesResult.stderr)
        }
      });
    }
    let pagesData;
    try {
      pagesData = JSON.parse(pagesResult.stdout);
    } catch (error) {
      throw preflightFailure("GitHub Pages response could not be parsed.", {
        code: "PAGES_RESPONSE_INVALID",
        instructions: pagesFix,
        evidence: { repository: repository.slug },
        cause: error
      });
    }
    if (pagesData.build_type !== "workflow") {
      throw preflightFailure(
        "GitHub Pages Source must be GitHub Actions.",
        {
          code: "PAGES_SOURCE_NOT_ACTIONS",
          instructions: pagesFix,
          evidence: {
            repository: repository.slug,
            branch: ghTarget.branch,
            buildType: pagesData.build_type ?? null,
            source: pagesData.source ?? null,
            htmlUrl: pagesData.html_url ?? null
          }
        }
      );
    }
    if (typeof pagesData.html_url !== "string" || pagesData.html_url === "") {
      throw preflightFailure("GitHub Pages URL could not be determined.", {
        code: "PAGES_URL_MISSING",
        instructions: pagesFix,
        evidence: { repository: repository.slug, branch: ghTarget.branch }
      });
    }
    const htmlUrl = pagesData.html_url.endsWith("/")
      ? pagesData.html_url
      : `${pagesData.html_url}/`;
    if (!ghTarget.urls.includes(htmlUrl)) {
      throw preflightFailure(
        "Configured GitHub Pages smoke URLs do not include the live Pages URL.",
        {
          code: "PAGES_URL_MISMATCH",
          instructions: [
            "Fix the gh urls in .github/deployment-targets.json to include " +
              "the live Pages URL, or correct the Pages custom domain.",
            "Commit the config fix, then rerun the same release command."
          ],
          evidence: {
            repository: repository.slug,
            htmlUrl,
            configuredUrls: [...ghTarget.urls]
          }
        }
      );
    }
    pages = Object.freeze({
      buildType: pagesData.build_type,
      htmlUrl,
      cname: pagesData.cname ?? null,
      source: pagesData.source ?? null
    });
  }

  const manualProviders = Object.freeze(
    plan.targets
      .filter((target) => ["netlify", "render"].includes(target.provider))
      .map((target) =>
        Object.freeze({
          role: target.role,
          provider: target.provider,
          branch: target.branch,
          urls: target.urls
        })
      )
  );

  const runLocalGates = options.runLocalGates !== false;
  let marker = null;
  if (runLocalGates) {
    const gates = [
      {
        script: "predeploy",
        code: "PREDEPLOY_FAILED",
        message: "Predeploy failed.",
        instructions: [
          "Fix every predeploy failure on the source branch.",
          "Commit the fix, then rerun the same release command."
        ]
      },
      {
        script: "test:release",
        code: "RELEASE_TESTS_FAILED",
        message: "Release tests failed.",
        instructions: [
          "Fix every release test failure on the source branch.",
          "Commit the fix, then rerun the same release command."
        ]
      },
      {
        script: "build",
        code: "PRODUCTION_BUILD_FAILED",
        message: "Production build failed.",
        instructions: [
          "Fix every production build failure on the source branch.",
          "Commit the fix, then rerun the same release command."
        ],
        env: {
          ...env,
          GITHUB_SHA: plan.source.sha,
          COMMIT_REF: plan.source.sha,
          RENDER_GIT_COMMIT: plan.source.sha
        }
      }
    ];

    for (const gate of gates) {
      try {
        await run("npm", ["run", gate.script], {
          cwd: root,
          env: gate.env ?? env
        });
      } catch (error) {
        throw preflightFailure(gate.message, {
          code: gate.code,
          instructions: gate.instructions,
          evidence: { command: `npm run ${gate.script}`, tag: plan.tag },
          cause: error
        });
      }
    }

    const markerPath = `dist/${policy.markerFile}`;
    let markerText;
    try {
      markerText = await readFile(repoPath(root, markerPath), "utf8");
    } catch (error) {
      throw preflightFailure(
        "Production build did not produce the version marker.",
        {
          code:
            error?.code === "ENOENT"
              ? "VERSION_MARKER_MISSING"
              : "VERSION_MARKER_UNREADABLE",
          instructions: [
            `Run npm run build and confirm ${markerPath} is generated.`,
            "Fix the version marker build integration, commit, then rerun."
          ],
          evidence: { path: markerPath, tag: plan.tag },
          cause: error
        }
      );
    }

    let markerData;
    try {
      markerData = JSON.parse(markerText);
    } catch (error) {
      throw preflightFailure("Version marker is not valid JSON.", {
        code: "VERSION_MARKER_INVALID",
        instructions: [
          `Fix the build so ${markerPath} contains the version marker JSON.`,
          "Commit the fix, then rerun the same release command."
        ],
        evidence: { path: markerPath, tag: plan.tag },
        cause: error
      });
    }

    const markerKeys = isRecord(markerData)
      ? Object.keys(markerData).sort()
      : [];
    if (
      !isRecord(markerData) ||
      markerKeys.join(",") !== "commit,version" ||
      markerData.version !== 1 ||
      typeof markerData.commit !== "string" ||
      !/^[0-9a-f]{40}$/i.test(markerData.commit)
    ) {
      throw preflightFailure("Version marker has an invalid schema.", {
        code: "VERSION_MARKER_INVALID",
        instructions: [
          `Fix the build so ${markerPath} contains only version 1 and commit.`,
          "Commit the fix, then rerun the same release command."
        ],
        evidence: {
          path: markerPath,
          keys: markerKeys,
          version: markerData?.version ?? null,
          commit:
            typeof markerData?.commit === "string" ? markerData.commit : null,
          tag: plan.tag
        }
      });
    }

    const markerCommit = markerData.commit.toLowerCase();
    if (markerCommit !== plan.source.sha) {
      throw preflightFailure("Version marker commit does not match source.", {
        code: "VERSION_MARKER_MISMATCH",
        instructions: [
          "Fix the build commit resolution so the marker records the source commit.",
          "Commit the fix, then rerun the same release command."
        ],
        evidence: {
          path: markerPath,
          expectedCommit: plan.source.sha,
          actualCommit: markerCommit,
          tag: plan.tag
        }
      });
    }
    marker = Object.freeze({
      file: policy.markerFile,
      path: markerPath,
      commit: markerCommit
    });

    const afterStatus = parseGitStatusZ(
      (
        await run(
          "git",
          ["status", "--porcelain=v1", "-z", "--untracked-files=all"],
          { cwd: root }
        )
      ).stdout
    );
    if (!afterStatus.clean) {
      throw preflightFailure("Local release gates dirtied the working tree.", {
        code: "LOCAL_GATES_DIRTIED_WORKTREE",
        instructions: [
          "Review and commit the generated changes, or restore the tree.",
          "Rerun the same release command."
        ],
        evidence: { entries: dirtyEntries(afterStatus), tag: plan.tag }
      });
    }
  }

  return Object.freeze({
    root,
    config,
    repository,
    source: plan.source,
    remoteBranches,
    remoteTags,
    sourceAncestry,
    lock,
    plan,
    settingsIdentity,
    gitIdentity,
    operator: Object.freeze({ login }),
    pages,
    manualProviders,
    gates: Object.freeze({
      ran: runLocalGates,
      predeploy: runLocalGates,
      testRelease: runLocalGates,
      build: runLocalGates,
      marker
    })
  });
}
