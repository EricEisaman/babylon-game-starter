import fs from "node:fs";
import { pathToFileURL } from "node:url";

import {
  parseDeploymentConfig,
  validateDeploymentConfig
} from "./config.mjs";
import {
  CANONICAL_FILES,
  DECLARATION_FILES,
  targetIdentity
} from "./deployment-identity.mjs";
import { POLICY, syncBranchName } from "./policy.mjs";
import { parseRepositoryRemote } from "./repository.mjs";
import { createCommandRunner } from "./runner.mjs";
import { inspectTargetState } from "./target-state.mjs";

export const SYNC_WORKFLOW_FILE =
  "sync-feature-tag-to-deploy-branches.yml";

const COMMAND_OPTIONS = Object.freeze({
  matrix: Object.freeze(["config", "tag"]),
  "canonical-files": Object.freeze([]),
  "is-canonical": Object.freeze(["path"]),
  "validate-existing": Object.freeze([
    "config",
    "role",
    "source-sha",
    "sync-sha",
    "repository",
    "cwd"
  ])
});

const REQUIRED_OPTIONS = Object.freeze({
  matrix: Object.freeze(["config", "tag"]),
  "canonical-files": Object.freeze([]),
  "is-canonical": Object.freeze(["path"]),
  "validate-existing": Object.freeze([
    "config",
    "role",
    "source-sha",
    "sync-sha",
    "repository"
  ])
});

export function buildSyncMatrix(config, tag, policy = POLICY) {
  const validated = validateDeploymentConfig(config, policy);
  return Object.freeze(
    Object.entries(policy.roles)
      .filter(([role]) => Object.hasOwn(validated.targets, role))
      .map(([role, rolePolicy]) =>
        Object.freeze({
          role,
          target_branch: validated.targets[role].branch,
          deployment_name: rolePolicy.label,
          preserve_settings: rolePolicy.deployment,
          sync_branch: syncBranchName(role, tag, policy)
        })
      )
  );
}

export function isCanonicalSyncPath(path) {
  if (typeof path !== "string" || path === "") {
    return false;
  }
  if (CANONICAL_FILES.includes(path) || DECLARATION_FILES.includes(path)) {
    return true;
  }
  return /^\.github\/workflows\/[^/]+\.ya?ml$/.test(path);
}

function parseRepositorySlug(slug) {
  if (typeof slug !== "string" || slug.trim() !== slug) {
    throw new TypeError("Repository must use owner/name form.");
  }
  return parseRepositoryRemote(`https://github.com/${slug}.git`);
}

export async function validateExistingSyncBranch(options = {}) {
  const policy = options.policy ?? POLICY;
  const config = validateDeploymentConfig(options.config, policy);
  const role = options.role;
  if (typeof role !== "string" || !Object.hasOwn(config.targets, role)) {
    throw new TypeError(`Sync role is not configured: ${String(role)}`);
  }
  const repository =
    typeof options.repository === "string"
      ? parseRepositorySlug(options.repository)
      : options.repository;
  const target = targetIdentity(
    { role, branch: config.targets[role].branch, repository },
    policy
  );
  return inspectTargetState({
    run: options.run,
    cwd: options.cwd,
    sourceSha: options.sourceSha,
    target,
    commitSha: options.syncSha,
    stage: "workflow"
  });
}

export function parseSyncWorkflowArgs(argv) {
  if (!Array.isArray(argv) || argv.length === 0) {
    throw new TypeError("Sync workflow command is required.");
  }
  const [command, ...rest] = argv;
  if (!Object.hasOwn(COMMAND_OPTIONS, command)) {
    throw new TypeError(`Unknown sync workflow command: ${String(command)}`);
  }
  const allowed = new Set(COMMAND_OPTIONS[command]);
  const options = {};
  for (let index = 0; index < rest.length; index += 2) {
    const flag = rest[index];
    const value = rest[index + 1];
    if (typeof flag !== "string" || !flag.startsWith("--")) {
      throw new TypeError(`Expected an option flag, received: ${String(flag)}`);
    }
    const name = flag.slice(2);
    if (!allowed.has(name)) {
      throw new TypeError(`Unknown option for ${command}: --${name}`);
    }
    if (Object.hasOwn(options, name)) {
      throw new TypeError(`Duplicate option for ${command}: --${name}`);
    }
    if (typeof value !== "string" || value === "" || value.startsWith("--")) {
      throw new TypeError(`Option --${name} requires a value.`);
    }
    options[name] = value;
  }
  for (const required of REQUIRED_OPTIONS[command]) {
    if (!Object.hasOwn(options, required)) {
      throw new TypeError(`Option --${required} is required for ${command}.`);
    }
  }
  return Object.freeze({ command, options: Object.freeze(options) });
}

function readConfig(path, readFile) {
  let text;
  try {
    text = readFile(path, "utf8");
  } catch (error) {
    throw new Error(
      `Could not read deployment config ${path}: ${error.message}. ` +
        "Commit .github/deployment-targets.json on the source ref, then rerun."
    );
  }
  return parseDeploymentConfig(text);
}

export async function runSyncWorkflowCli(argv, io = {}) {
  const readFile = io.readFile ?? fs.readFileSync;
  const write = io.write ?? ((text) => process.stdout.write(text));
  const writeError = io.writeError ?? ((text) => process.stderr.write(text));

  try {
    const { command, options } = parseSyncWorkflowArgs(argv);
    if (command === "canonical-files") {
      write(`${CANONICAL_FILES.join("\n")}\n`);
      return 0;
    }
    if (command === "is-canonical") {
      return isCanonicalSyncPath(options.path) ? 0 : 1;
    }

    const config = readConfig(options.config, readFile);
    if (command === "matrix") {
      write(
        `${JSON.stringify({ include: buildSyncMatrix(config, options.tag) })}\n`
      );
      return 0;
    }

    const cwd = options.cwd ?? process.cwd();
    const state = await validateExistingSyncBranch({
      config,
      role: options.role,
      repository: options.repository,
      sourceSha: options["source-sha"],
      syncSha: options["sync-sha"],
      cwd,
      run: io.run ?? createCommandRunner({ cwd })
    });
    if (state.satisfied) {
      write(`${JSON.stringify(state)}\n`);
      return 0;
    }
    writeError(
      [
        `Existing sync branch for ${state.role} does not match the locked release state.`,
        ...state.problems.map((entry) => `- ${entry.code}: ${entry.message}`),
        "Inspect the sync branch and pull request manually.",
        "Delete or repair the sync branch manually; the workflow will not force-push it.",
        "Rerun the failed workflow job after repairing the sync state."
      ].join("\n") + "\n"
    );
    return 1;
  } catch (error) {
    writeError(`${error.message}\n`);
    return 2;
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  process.exitCode = await runSyncWorkflowCli(process.argv.slice(2));
}
