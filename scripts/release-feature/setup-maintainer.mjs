import { randomUUID } from "node:crypto";
import {
  lstat,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  writeFile
} from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline/promises";

import {
  branchNameError,
  ConfigError,
  deployWorkflowError,
  formatDeploymentConfig,
  normalizeSmokeUrl,
  parseDeploymentConfig,
  validateDeploymentConfig
} from "./config.mjs";
import { assertPolicy, POLICY } from "./policy.mjs";
import { parseRepositoryRemote } from "./repository.mjs";
import {
  buildManualCheckpoints,
  clearSetupProgress,
  configFingerprint,
  loadSetupProgress,
  reconcileSetupProgress,
  runManualCheckpoints,
  saveSetupProgress,
  SetupProgressError,
  setupProgressPath
} from "./setup-checkpoints.mjs";
import { createCommandRunner } from "./runner.mjs";

const HOST_WORD = "git" + "hub";
const PAGES_HOST = `${HOST_WORD}.io`;
const DEFAULT_BRANCHES = Object.freeze({
  main: "main",
  gh: "gh-deploy",
  netlify: "netlify-deployment",
  render: "render-deploy"
});
const DEFAULT_WORKFLOWS = Object.freeze({
  gh: ["deploy", HOST_WORD, "pages.yml"].join("-")
});
const ROLE_HELP = Object.freeze({
  main: "Canonical branch that receives the feature merge first.",
  gh: "Static Pages deployment branch.",
  netlify: "Static Netlify deployment branch.",
  render: "Render web-service deployment branch."
});

export class SetupError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = "SetupError";
    this.code = options.code ?? "SETUP_FAILED";
    this.exitCode = options.exitCode ?? 2;
    this.instructions = Object.freeze([...(options.instructions ?? [])]);
    this.issues = Object.freeze([...(options.issues ?? [])]);
    if (options.cause !== undefined) {
      this.cause = options.cause;
    }
  }
}

function emptyTargets(policy) {
  const targets = {};
  for (const role of Object.keys(policy.roles)) {
    targets[role] = {
      branch: null,
      urls: [],
      deployWorkflow: null,
      disabled: false,
      specified: false
    };
  }
  return targets;
}

export function parseSetupArgs(argv, policy = POLICY) {
  assertPolicy(policy);
  if (!Array.isArray(argv) || argv.some((arg) => typeof arg !== "string")) {
    throw new SetupError("Setup arguments must be an array of strings.", {
      code: "ARGUMENT_INVALID",
      issues: ["Arguments must be an array of strings."]
    });
  }

  const issues = [];
  const seen = new Set();
  const targets = emptyTargets(policy);
  const booleans = {
    yes: false,
    force: false,
    "dry-run": false,
    json: false,
    check: false,
    print: false,
    probe: false,
    resume: false,
    checkpoints: false,
    "skip-checkpoints": false,
    "restart-checkpoints": false,
    help: false
  };
  const booleanFlags = new Set(Object.keys(booleans));
  const valueFlags = new Map();
  for (const role of Object.keys(policy.roles)) {
    valueFlags.set(`${role}-branch`, { role, field: "branch" });
    if (policy.roles[role].deployment) {
      valueFlags.set(`${role}-url`, { role, field: "urls" });
      valueFlags.set(`${role}-deploy-workflow`, {
        role,
        field: "deployWorkflow"
      });
      booleanFlags.add(`no-${role}`);
    }
  }

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "-h") {
      if (seen.has("help")) {
        issues.push("--help must not be repeated.");
      }
      seen.add("help");
      booleans.help = true;
      continue;
    }
    if (!token.startsWith("--") || token === "--") {
      issues.push(`Unexpected positional argument: ${token}.`);
      continue;
    }
    const equalsIndex = token.indexOf("=");
    const name =
      equalsIndex === -1 ? token.slice(2) : token.slice(2, equalsIndex);
    const inlineValue =
      equalsIndex === -1 ? null : token.slice(equalsIndex + 1);

    if (booleanFlags.has(name)) {
      if (seen.has(name)) {
        issues.push(`--${name} must not be repeated.`);
      }
      seen.add(name);
      if (inlineValue !== null) {
        issues.push(`--${name} does not accept a value.`);
      }
      if (name.startsWith("no-")) {
        const role = name.slice(3);
        targets[role].disabled = true;
        targets[role].specified = true;
      } else {
        booleans[name] = true;
      }
      continue;
    }

    const valueFlag = valueFlags.get(name);
    if (valueFlag === undefined) {
      issues.push(`Unknown argument: --${name}.`);
      continue;
    }
    if (valueFlag.field !== "urls" && seen.has(name)) {
      issues.push(`--${name} must not be repeated.`);
    }
    seen.add(name);
    let value = inlineValue;
    if (value === null) {
      const next = argv[index + 1];
      if (next === undefined || next.startsWith("--")) {
        issues.push(`--${name} requires a value.`);
        continue;
      }
      value = next;
      index += 1;
    }
    if (value === "") {
      issues.push(`--${name} requires a non-empty value.`);
      continue;
    }
    const target = targets[valueFlag.role];
    target.specified = true;
    if (valueFlag.field === "urls") {
      target.urls.push(value);
    } else {
      target[valueFlag.field] = value;
    }
  }

  const hasConfigFlags = Object.values(targets).some(
    (target) => target.specified
  );
  if (booleans.help && argv.length > 1) {
    issues.push("--help cannot be combined with other arguments.");
  }
  if (booleans.check && booleans.print) {
    issues.push("--check and --print cannot be combined.");
  }
  const checkpointFlags =
    booleans.resume ||
    booleans.checkpoints ||
    booleans["skip-checkpoints"] ||
    booleans["restart-checkpoints"];
  if (
    (booleans.check || booleans.print) &&
    (hasConfigFlags ||
      booleans.yes ||
      booleans.force ||
      booleans["dry-run"] ||
      checkpointFlags)
  ) {
    issues.push(
      "--check and --print cannot be combined with config, write, or checkpoint flags."
    );
  }
  if (booleans.probe && !booleans.check) {
    issues.push("--probe can only be used with --check.");
  }
  if (booleans["dry-run"] && booleans.yes) {
    issues.push("--dry-run cannot be combined with --yes.");
  }
  if (booleans.resume && booleans.checkpoints) {
    issues.push("--resume and --checkpoints are aliases; use only one.");
  }
  if (
    booleans["skip-checkpoints"] &&
    (booleans.resume ||
      booleans.checkpoints ||
      booleans["restart-checkpoints"])
  ) {
    issues.push(
      "--skip-checkpoints cannot be combined with --resume, --checkpoints, or --restart-checkpoints."
    );
  }
  if (
    (booleans.resume || booleans.checkpoints) &&
    (hasConfigFlags || booleans.yes || booleans.force || booleans["dry-run"])
  ) {
    issues.push(
      "--resume and --checkpoints cannot be combined with config or write flags."
    );
  }
  if (
    booleans["skip-checkpoints"] &&
    (hasConfigFlags || booleans.yes || booleans.force || booleans["dry-run"])
  ) {
    issues.push(
      "--skip-checkpoints only applies to interactive setup without config or write flags."
    );
  }
  if (
    booleans["restart-checkpoints"] &&
    (hasConfigFlags || booleans.yes || booleans.force || booleans["dry-run"])
  ) {
    issues.push(
      "--restart-checkpoints cannot be combined with config or write flags."
    );
  }
  for (const [role, target] of Object.entries(targets)) {
    if (
      target.disabled &&
      (target.branch !== null ||
        target.urls.length > 0 ||
        target.deployWorkflow !== null)
    ) {
      issues.push(`--no-${role} cannot be combined with --${role}-* flags.`);
    }
  }

  if (issues.length > 0) {
    throw new SetupError(
      ["Invalid setup arguments:", ...issues.map((issue) => `- ${issue}`)].join(
        "\n"
      ),
      {
        code: "ARGUMENT_INVALID",
        issues,
        instructions: ["Run npm run setup:maintainer -- --help."]
      }
    );
  }

  for (const target of Object.values(targets)) {
    target.urls = Object.freeze([...target.urls]);
    Object.freeze(target);
  }
  return Object.freeze({
    mode: booleans.help
      ? "help"
      : booleans.check
        ? "check"
        : booleans.print
          ? "print"
          : booleans.resume || booleans.checkpoints
            ? "checkpoints"
            : "setup",
    targets: Object.freeze(targets),
    hasConfigFlags,
    yes: booleans.yes,
    force: booleans.force,
    dryRun: booleans["dry-run"],
    json: booleans.json,
    probe: booleans.probe,
    resume: booleans.resume,
    checkpoints: booleans.checkpoints,
    skipCheckpoints: booleans["skip-checkpoints"],
    restartCheckpoints: booleans["restart-checkpoints"],
    help: booleans.help
  });
}

export function formatSetupHelp(policy = POLICY) {
  assertPolicy(policy);
  return [
    "New Maintainer Wizard",
    "",
    "Create, inspect, or validate the deployment target config used by",
    "the feature release orchestration system.",
    "",
    "Usage:",
    "  npm run setup:maintainer [--skip-checkpoints]",
    "  npm run setup:maintainer -- --resume [--restart-checkpoints]",
    "  npm run setup:maintainer -- --check [--probe] [--json]",
    "  npm run setup:maintainer -- --print [--json]",
    "  npm run setup:maintainer -- [target flags] --dry-run",
    "  npm run setup:maintainer -- [target flags] --yes [--force]",
    "",
    "Interactive mode:",
    "  Run with no arguments in a terminal. The wizard detects the",
    "  repository, branches, workflows, and any existing config, then",
    "  guides you through targets, branches, public URLs, deploy",
    "  workflows, and a review screen with edit and cancel choices.",
    "  After writing the config, it pauses at manual checkpoints for",
    "  provider and repository settings, rechecks automatically, and",
    "  supports retry, skip, edit, quit, and resume.",
    "",
    "Target flags:",
    "  --main-branch <branch>          Main branch. Default: main.",
    "  --gh-branch <branch>            Pages deployment branch.",
    "  --gh-url <url>                  Pages public URL. Repeatable.",
    "  --gh-deploy-workflow <file>     Pages deploy workflow filename.",
    "  --no-gh                         Omit the Pages target.",
    "  --netlify-branch <branch>       Netlify deployment branch.",
    "  --netlify-url <url>             Netlify public URL. Repeatable.",
    "  --netlify-deploy-workflow <file>",
    "                                  Optional Netlify deploy workflow.",
    "  --no-netlify                    Omit the Netlify target.",
    "  --render-branch <branch>        Render deployment branch.",
    "  --render-url <url>              Render public URL. Repeatable.",
    "  --render-deploy-workflow <file> Optional Render deploy workflow.",
    "  --no-render                     Omit the Render target.",
    "",
    "Modes and write controls:",
    "  --check       Validate the committed config, workflow files, and",
    "                branch presence. Warnings do not fail the check.",
    "  --probe       With --check, request each public URL and fail if",
    "                any response is not successful.",
    "  --print       Print the canonical committed config.",
    "  --resume, --checkpoints",
    "                Resume manual checkpoints for the existing config.",
    "  --skip-checkpoints",
    "                Interactive config only; do not run checkpoints.",
    "  --restart-checkpoints",
    "                Discard saved checkpoint progress and start it over.",
    "  --dry-run     Print the candidate config and changes. No write.",
    "  --yes         Confirm a non-interactive write.",
    "  --force       Replace an existing different config.",
    "  --json        Emit one versioned JSON result object on stdout.",
    "  --help, -h    Show this help.",
    "",
    "Rules:",
    `  Config path: ${policy.configPath}`,
    "  At least one deployment target is required.",
    "  Each included deployment target needs a branch and public URL.",
    "  URLs must be public https URLs whose path ends with /.",
    "  A deploy workflow is optional. Omit it when the provider",
    "  auto-deploys the branch; the release smoke marker still",
    "  verifies the deployed commit.",
    "  Interactive mode writes the config and local checkpoint",
    "  progress inside .git. It does not create branches, provider",
    "  sites, repository settings, or commits; those steps are manual",
    "  checkpoints that the wizard waits on and rechecks.",
    "",
    "Examples:",
    "  npm run setup:maintainer",
    "  npm run setup:maintainer -- --resume",
    "  npm run setup:maintainer -- --check --probe",
    "  npm run setup:maintainer -- --gh-branch gh-deploy \\",
    "    --gh-url https://owner.example.com/repo/ \\",
    `    --gh-deploy-workflow ${DEFAULT_WORKFLOWS.gh} --dry-run`,
    "  npm run setup:maintainer -- --gh-branch gh-deploy \\",
    "    --gh-url https://owner.example.com/repo/ \\",
    `    --gh-deploy-workflow ${DEFAULT_WORKFLOWS.gh} --yes`,
    "",
    "Exit codes: 0 success, 2 invalid input or failed check,",
    "1 unexpected setup failure, 130 interrupted."
  ].join("\n") + "\n";
}

export function buildConfigFromArgs(args, policy = POLICY) {
  assertPolicy(policy);
  const issues = [];
  const targets = {
    main: { branch: args.targets.main.branch ?? DEFAULT_BRANCHES.main }
  };
  const mainError = branchNameError(targets.main.branch, policy);
  if (mainError !== null) {
    issues.push(`--main-branch ${mainError}`);
  }

  let deploymentCount = 0;
  for (const [role, rolePolicy] of Object.entries(policy.roles)) {
    if (!rolePolicy.deployment) {
      continue;
    }
    const input = args.targets[role];
    if (!input.specified || input.disabled) {
      continue;
    }
    deploymentCount += 1;
    if (input.branch === null) {
      issues.push(`--${role}-branch is required when ${role} is configured.`);
    } else {
      const error = branchNameError(input.branch, policy);
      if (error !== null) {
        issues.push(`--${role}-branch ${error}`);
      }
    }
    if (input.urls.length === 0) {
      issues.push(`--${role}-url is required when ${role} is configured.`);
    }
    const urls = [];
    for (const url of input.urls) {
      try {
        urls.push(normalizeSmokeUrl(url));
      } catch (error) {
        issues.push(`--${role}-url: ${error.message}`);
      }
    }
    if (input.deployWorkflow !== null) {
      const error = deployWorkflowError(input.deployWorkflow);
      if (error !== null) {
        issues.push(`--${role}-deploy-workflow ${error}`);
      }
    }
    targets[role] = {
      branch: input.branch,
      urls,
      ...(input.deployWorkflow === null
        ? {}
        : { deployWorkflow: input.deployWorkflow })
    };
  }
  if (deploymentCount === 0) {
    issues.push("At least one deployment target must be configured.");
  }
  if (issues.length > 0) {
    throw new SetupError(
      ["Invalid deployment config:", ...issues.map((issue) => `- ${issue}`)].join(
        "\n"
      ),
      {
        code: "SETUP_CONFIG_INVALID",
        issues,
        instructions: ["Fix the target flags, then rerun the same command."]
      }
    );
  }
  try {
    return validateDeploymentConfig(
      { version: policy.configVersion, targets },
      policy
    );
  } catch (error) {
    if (error instanceof ConfigError) {
      throw new SetupError(error.message, {
        code: "SETUP_CONFIG_INVALID",
        issues: error.issues,
        instructions: ["Fix the target flags, then rerun the same command."],
        cause: error
      });
    }
    throw error;
  }
}

export async function detectEnvironment(options = {}) {
  const policy = options.policy ?? POLICY;
  assertPolicy(policy);
  const cwd = options.cwd ?? process.cwd();
  const run =
    options.run ?? createCommandRunner({ cwd, env: options.env ?? process.env });
  const readFileImpl = options.readFileImpl ?? readFile;
  const readdirImpl = options.readdirImpl ?? readdir;

  const rootResult = await run("git", ["rev-parse", "--show-toplevel"], {
    cwd,
    check: false
  });
  const root = rootResult.stdout.trim();
  if (rootResult.code !== 0 || root === "") {
    throw new SetupError("Run the wizard inside a git repository clone.", {
      code: "REPOSITORY_NOT_FOUND",
      instructions: [
        "Change into the repository clone, then rerun npm run setup:maintainer."
      ]
    });
  }

  const gitDirResult = await run(
    "git",
    ["rev-parse", "--absolute-git-dir"],
    { cwd: root, check: false }
  );
  const gitDir =
    gitDirResult.code === 0 && gitDirResult.stdout.trim() !== ""
      ? gitDirResult.stdout.trim()
      : path.join(root, ".git");

  const branchResult = await run(
    "git",
    ["symbolic-ref", "--quiet", "--short", "HEAD"],
    { cwd: root, check: false }
  );
  const currentBranch =
    branchResult.code === 0 ? branchResult.stdout.trim() || null : null;

  const remoteResult = await run("git", ["remote", "get-url", "origin"], {
    cwd: root,
    check: false
  });
  let repository = null;
  if (remoteResult.code === 0) {
    try {
      repository = parseRepositoryRemote(remoteResult.stdout.trim());
    } catch {
      repository = null;
    }
  }

  const localResult = await run(
    "git",
    ["for-each-ref", "--format=%(refname:short)", "refs/heads"],
    { cwd: root, check: false }
  );
  const remoteBranchResult = await run(
    "git",
    ["for-each-ref", "--format=%(refname)", "refs/remotes/origin"],
    { cwd: root, check: false }
  );
  const localBranches =
    localResult.code === 0
      ? localResult.stdout.split(/\r?\n/).filter(Boolean)
      : [];
  const remoteBranches =
    remoteBranchResult.code === 0
      ? remoteBranchResult.stdout
          .split(/\r?\n/)
          .filter(Boolean)
          .map((name) => name.replace(/^refs\/remotes\/origin\//, ""))
          .filter((name) => name !== "HEAD")
      : [];

  const configDir = path.dirname(policy.configPath);
  let workflows = [];
  try {
    workflows = (await readdirImpl(path.join(root, configDir, "workflows")))
      .filter((name) => /\.ya?ml$/.test(name))
      .sort();
  } catch (error) {
    if (error?.code !== "ENOENT") {
      throw new SetupError("Workflow directory could not be read.", {
        code: "WORKFLOW_DIRECTORY_READ_FAILED",
        instructions: ["Fix the workflow directory permissions, then rerun."],
        cause: error
      });
    }
  }

  const configPath = path.join(root, ...policy.configPath.split("/"));
  let existingConfigText = null;
  let existingConfig = null;
  let existingConfigError = null;
  try {
    existingConfigText = await readFileImpl(configPath, "utf8");
    try {
      existingConfig = parseDeploymentConfig(existingConfigText, policy);
    } catch (error) {
      existingConfigError = error;
    }
  } catch (error) {
    if (error?.code !== "ENOENT") {
      throw new SetupError("Deployment config could not be read.", {
        code: "CONFIG_READ_FAILED",
        instructions: ["Fix the config file permissions, then rerun."],
        cause: error
      });
    }
  }

  return Object.freeze({
    root,
    gitDir,
    currentBranch,
    repository,
    localBranches: Object.freeze(localBranches),
    remoteBranches: Object.freeze(remoteBranches),
    branchesKnown: localResult.code === 0 || remoteBranchResult.code === 0,
    workflows: Object.freeze(workflows),
    existingConfigText,
    existingConfig,
    existingConfigError
  });
}

export function formatConfigSummary(config, policy = POLICY) {
  const lines = [];
  for (const [role, rolePolicy] of Object.entries(policy.roles)) {
    const target = config.targets[role];
    if (target === undefined) {
      lines.push(`  ${rolePolicy.label}: not configured`);
      continue;
    }
    lines.push(`  ${rolePolicy.label} (${role}): branch ${target.branch}`);
    for (const url of target.urls ?? []) {
      lines.push(`    URL: ${url}`);
    }
    if (rolePolicy.deployment) {
      lines.push(
        `    Deploy workflow: ${target.deployWorkflow ?? "none, provider auto-deploy"}`
      );
    }
  }
  return lines.join("\n");
}

export function diffConfig(existing, candidate, policy = POLICY) {
  if (existing === null) {
    return Object.freeze(["create deployment config"]);
  }
  const changes = [];
  for (const role of Object.keys(policy.roles)) {
    const before = existing.targets[role];
    const after = candidate.targets[role];
    if (JSON.stringify(before) === JSON.stringify(after)) {
      continue;
    }
    if (before === undefined) {
      changes.push(`add ${role} target on branch ${after.branch}`);
    } else if (after === undefined) {
      changes.push(`remove ${role} target from branch ${before.branch}`);
    } else {
      changes.push(`update ${role} target`);
    }
  }
  return Object.freeze(changes);
}

function branchSet(environment) {
  return new Set([
    ...(environment.localBranches ?? []),
    ...(environment.remoteBranches ?? [])
  ]);
}

export function configWarnings(config, environment, policy = POLICY) {
  if (!environment.branchesKnown) {
    return Object.freeze([]);
  }
  const branches = branchSet(environment);
  const warnings = [];
  for (const [role, rolePolicy] of Object.entries(policy.roles)) {
    const target = config.targets[role];
    if (
      target !== undefined &&
      rolePolicy.deployment &&
      !branches.has(target.branch)
    ) {
      warnings.push(
        `${role} branch ${target.branch} does not exist yet; the first release will bootstrap it.`
      );
    }
  }
  return Object.freeze(warnings);
}

function assertConfigDeployable(config, environment, policy) {
  const missingWorkflows = [];
  for (const [role, target] of Object.entries(config.targets)) {
    if (
      target.deployWorkflow !== undefined &&
      !environment.workflows.includes(target.deployWorkflow)
    ) {
      missingWorkflows.push(`${role}: ${target.deployWorkflow}`);
    }
  }
  if (missingWorkflows.length > 0) {
    throw new SetupError(
      `Configured deploy workflow file is missing: ${missingWorkflows.join(", ")}.`,
      {
        code: "DEPLOY_WORKFLOW_MISSING",
        instructions: [
          environment.workflows.length > 0
            ? `Choose an existing workflow file: ${environment.workflows.join(", ")}.`
            : "Restore the workflow files in the repository, then rerun.",
          "Or omit the deploy workflow when the provider auto-deploys the branch."
        ]
      }
    );
  }
  if (
    environment.branchesKnown &&
    !branchSet(environment).has(config.targets.main.branch)
  ) {
    throw new SetupError(
      `Main branch ${config.targets.main.branch} was not found locally or on origin.`,
      {
        code: "MAIN_BRANCH_NOT_FOUND",
        instructions: [
          "Fix the main branch name, or fetch and create the branch first.",
          "Deployment branches may be missing; the first release bootstraps them."
        ]
      }
    );
  }
}

export async function writeConfigAtomic(root, config, policy = POLICY) {
  const configPath = path.join(root, ...policy.configPath.split("/"));
  const directory = path.dirname(configPath);
  await mkdir(directory, { recursive: true });
  try {
    const existing = await lstat(configPath);
    if (existing.isSymbolicLink()) {
      throw new SetupError("Deployment config path is a symbolic link.", {
        code: "CONFIG_SYMLINK",
        instructions: [
          "Replace the symbolic link with a regular file, then rerun."
        ]
      });
    }
    if (!existing.isFile()) {
      throw new SetupError("Deployment config path is not a regular file.", {
        code: "CONFIG_NOT_FILE",
        instructions: ["Remove the non-file config path, then rerun."]
      });
    }
  } catch (error) {
    if (error instanceof SetupError) {
      throw error;
    }
    if (error?.code !== "ENOENT") {
      throw error;
    }
  }
  const tempPath = path.join(
    directory,
    `.deployment-targets.json.tmp-${process.pid}-${randomUUID()}`
  );
  try {
    await writeFile(tempPath, formatDeploymentConfig(config, policy), {
      encoding: "utf8",
      flag: "wx",
      mode: 0o644
    });
    await rename(tempPath, configPath);
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
  return configPath;
}

function derivedPagesUrl(environment) {
  const repository = environment.repository;
  if (repository === null) {
    return null;
  }
  return `https://${repository.owner.toLowerCase()}.${PAGES_HOST}${repository.pagesBasePath}`;
}

async function collectInteractive(options) {
  const { ask, write, environment, policy, style } = options;
  const checkpointsEnabled = options.checkpointsEnabled !== false;
  let initial = options.initialConfig ?? environment.existingConfig;

  const askOrAbort = async (question) => {
    const answer = await ask(question);
    if (answer === null || answer === undefined) {
      throw new SetupError("Wizard input ended before setup completed.", {
        code: "SETUP_ABORTED",
        instructions: [
          "No config was written. Rerun npm run setup:maintainer in a terminal."
        ]
      });
    }
    return String(answer).trim();
  };
  const askYesNo = async (question, defaultValue) => {
    while (true) {
      const suffix = defaultValue ? "[Y/n]" : "[y/N]";
      const answer = (await askOrAbort(`${question} ${suffix} `)).toLowerCase();
      if (answer === "") {
        return defaultValue;
      }
      if (["y", "yes"].includes(answer)) {
        return true;
      }
      if (["n", "no"].includes(answer)) {
        return false;
      }
      write(`${style.warn("[!]")} Enter y or n.\n`);
    }
  };

  write(`${style.bold("New Maintainer Wizard")}\n`);
  write("Configure the deployment targets used by feature releases.\n");
  if (environment.repository !== null) {
    write(`Repository: ${environment.repository.slug}\n`);
  }
  write(`Repository root: ${environment.root}\n`);
  if (environment.currentBranch !== null) {
    write(`Current branch: ${environment.currentBranch}\n`);
  }
  if (environment.existingConfig !== null) {
    write(`Existing config: ${policy.configPath} (valid)\n`);
  } else if (environment.existingConfigText !== null) {
    write(
      `${style.warn("[!]")} Existing config is invalid and will only be replaced after review.\n`
    );
  } else {
    write(`Existing config: none at ${policy.configPath}\n`);
  }
  write(
    checkpointsEnabled
      ? "This wizard writes that config, saves checkpoint progress inside .git, and pauses at manual steps it cannot perform. It does not create branches, provider sites, repository settings, or commits.\n"
      : "This wizard writes only that config file. It does not create branches, provider sites, repository settings, or commits.\n"
  );

  while (true) {
    write(`\n${style.bold("Step 1 of 5: Deployment targets")}\n`);
    const included = [];
    for (const [role, rolePolicy] of Object.entries(policy.roles)) {
      if (!rolePolicy.deployment) {
        continue;
      }
      const defaultValue =
        initial === null ? true : initial.targets[role] !== undefined;
      write(`  ${rolePolicy.label}: ${ROLE_HELP[role]}\n`);
      if (await askYesNo(`Include ${rolePolicy.label}?`, defaultValue)) {
        included.push(role);
      }
    }
    if (included.length === 0) {
      write(
        `${style.warn("[!]")} At least one deployment target is required.\n`
      );
      continue;
    }

    write(`\n${style.bold("Step 2 of 5: Branches")}\n`);
    const branches = {};
    const usedBranches = new Map();
    for (const role of ["main", ...included]) {
      const label = policy.roles[role].label;
      const defaultValue =
        initial?.targets[role]?.branch ?? DEFAULT_BRANCHES[role];
      while (true) {
        const answer = await askOrAbort(
          `${label} branch [${defaultValue}]: `
        );
        const branch = answer === "" ? defaultValue : answer;
        const error = branchNameError(branch, policy);
        if (error !== null) {
          write(`${style.warn("[!]")} Branch ${error}\n`);
          continue;
        }
        if (usedBranches.has(branch)) {
          write(
            `${style.warn("[!]")} Branch ${branch} is already used by ${usedBranches.get(branch)}.\n`
          );
          continue;
        }
        if (
          role === "main" &&
          environment.branchesKnown &&
          !branchSet(environment).has(branch)
        ) {
          write(
            `${style.warn("[!]")} Main branch ${branch} was not found locally or on origin.\n`
          );
          if (!(await askYesNo("Use it anyway?", false))) {
            continue;
          }
        }
        branches[role] = branch;
        usedBranches.set(branch, role);
        if (
          role !== "main" &&
          environment.branchesKnown &&
          !branchSet(environment).has(branch)
        ) {
          write(
            `  Note: ${branch} does not exist yet; the first release will bootstrap it.\n`
          );
        }
        break;
      }
    }

    write(`\n${style.bold("Step 3 of 5: Public URLs")}\n`);
    write(
      "Use the public https root for each deployment. The release checks version.json under that root.\n"
    );
    const urlsByRole = {};
    const usedUrls = new Map();
    for (const role of included) {
      const label = policy.roles[role].label;
      const defaultUrls =
        initial?.targets[role]?.urls ??
        (role === "gh" && derivedPagesUrl(environment) !== null
          ? [derivedPagesUrl(environment)]
          : []);
      const defaultText = defaultUrls.join(", ");
      while (true) {
        const answer = await askOrAbort(
          defaultText === ""
            ? `${label} URL: `
            : `${label} URL [${defaultText}]: `
        );
        const rawUrls = (answer === "" ? defaultText : answer)
          .split(",")
          .map((value) => value.trim())
          .filter(Boolean);
        if (rawUrls.length === 0) {
          write(`${style.warn("[!]")} At least one URL is required.\n`);
          continue;
        }
        const normalized = [];
        let invalid = null;
        for (const rawUrl of rawUrls) {
          try {
            const url = normalizeSmokeUrl(rawUrl);
            if (usedUrls.has(url) || normalized.includes(url)) {
              invalid = `URL ${url} is already used.`;
              break;
            }
            normalized.push(url);
          } catch (error) {
            invalid = error.message;
            break;
          }
        }
        if (invalid !== null) {
          write(`${style.warn("[!]")} ${invalid}\n`);
          continue;
        }
        urlsByRole[role] = normalized;
        for (const url of normalized) {
          usedUrls.set(url, role);
        }
        break;
      }
    }

    write(`\n${style.bold("Step 4 of 5: Deploy workflows")}\n`);
    write(
      "Name a workflow file only when the release should wait for that workflow. Enter none when the provider auto-deploys the branch.\n"
    );
    if (environment.workflows.length > 0) {
      write(`Available workflows: ${environment.workflows.join(", ")}\n`);
    }
    const workflowsByRole = {};
    for (const role of included) {
      const label = policy.roles[role].label;
      const defaultValue =
        initial?.targets[role]?.deployWorkflow ??
        (DEFAULT_WORKFLOWS[role] !== undefined &&
        environment.workflows.includes(DEFAULT_WORKFLOWS[role])
          ? DEFAULT_WORKFLOWS[role]
          : null);
      while (true) {
        const answer = await askOrAbort(
          `${label} deploy workflow [${defaultValue ?? "none"}]: `
        );
        const value =
          answer === "" ? defaultValue : answer.toLowerCase() === "none" ? null : answer;
        if (value === null) {
          workflowsByRole[role] = null;
          break;
        }
        const error = deployWorkflowError(value);
        if (error !== null) {
          write(`${style.warn("[!]")} Deploy workflow ${error}\n`);
          continue;
        }
        if (!environment.workflows.includes(value)) {
          write(
            `${style.warn("[!]")} Workflow file ${value} was not found in the repository.\n`
          );
          continue;
        }
        workflowsByRole[role] = value;
        break;
      }
    }

    const targets = { main: { branch: branches.main } };
    for (const role of included) {
      targets[role] = {
        branch: branches[role],
        urls: urlsByRole[role],
        ...(workflowsByRole[role] === null
          ? {}
          : { deployWorkflow: workflowsByRole[role] })
      };
    }
    const candidate = validateDeploymentConfig(
      { version: policy.configVersion, targets },
      policy
    );
    const warnings = configWarnings(candidate, environment, policy);
    const changes = diffConfig(environment.existingConfig, candidate, policy);
    const unchanged =
      environment.existingConfig !== null &&
      formatDeploymentConfig(environment.existingConfig, policy) ===
        formatDeploymentConfig(candidate, policy);

    write(`\n${style.bold("Step 5 of 5: Review")}\n`);
    write(`${formatConfigSummary(candidate, policy)}\n`);
    for (const warning of warnings) {
      write(`${style.warn("[!]")} ${warning}\n`);
    }
    write(
      unchanged
        ? "Changes: none. The committed config already matches.\n"
        : `Changes: ${changes.join("; ")}.\n`
    );
    write(`\n${formatDeploymentConfig(candidate, policy)}`);

    while (true) {
      const answer = (
        await askOrAbort(
          unchanged
            ? "Choose [d]one, [e]dit, or [c]ancel [d]: "
            : "Choose [w]rite config, [e]dit, or [c]ancel [w]: "
        )
      ).toLowerCase();
      const choice = answer === "" ? (unchanged ? "d" : "w") : answer;
      if (["e", "edit"].includes(choice)) {
        initial = candidate;
        break;
      }
      if (["c", "cancel"].includes(choice)) {
        return Object.freeze({ cancelled: true, config: candidate, warnings });
      }
      if (unchanged && ["d", "done", "w", "write"].includes(choice)) {
        return Object.freeze({
          cancelled: false,
          unchanged: true,
          config: candidate,
          warnings
        });
      }
      if (!unchanged && ["w", "write"].includes(choice)) {
        return Object.freeze({
          cancelled: false,
          unchanged: false,
          config: candidate,
          warnings
        });
      }
      write(`${style.warn("[!]")} Enter ${unchanged ? "d, e, or c" : "w, e, or c"}.\n`);
    }
  }
}

function releaseCommand(config, policy) {
  const pairs = Object.keys(policy.roles)
    .filter((role) => config.targets[role] !== undefined)
    .map((role) => `${role}=${config.targets[role].branch}`)
    .join(",");
  return `npm run release:feature -- --deployment-branches ${pairs} --dry-run`;
}

function nextSteps(config, policy, options = {}) {
  if (options.checkpointsComplete) {
    return [
      "Run npm run setup:maintainer -- --check --probe.",
      `Preview a release: ${releaseCommand(config, policy)}`
    ];
  }
  if (options.resumeCheckpoints) {
    return [
      "Resume manual checkpoints: npm run setup:maintainer -- --resume.",
      "Run npm run setup:maintainer -- --check --probe.",
      `Preview a release: ${releaseCommand(config, policy)}`
    ];
  }
  return [
    `Review and commit ${policy.configPath} on the source branch.`,
    "Finish manual checkpoints: npm run setup:maintainer -- --resume.",
    "Run npm run setup:maintainer -- --check --probe.",
    `Preview a release: ${releaseCommand(config, policy)}`
  ];
}

function verifyPass(detail) {
  return Object.freeze({ status: "pass", detail });
}

function verifyFail(detail) {
  return Object.freeze({ status: "fail", detail });
}

function verifyInconclusive(detail) {
  return Object.freeze({ status: "inconclusive", detail });
}

async function cancelResponseBody(response) {
  try {
    await response?.body?.cancel?.();
  } catch {
    // The status and marker body are the verification evidence.
  }
}

async function verifyPublicUrlCheckpoint(checkpoint, config, policy, fetchImpl) {
  const target = config.targets[checkpoint.role];
  if (target === undefined || (target.urls ?? []).length === 0) {
    return verifyFail(`No public URL is configured for ${checkpoint.role}.`);
  }
  if (typeof fetchImpl !== "function") {
    return verifyInconclusive(
      `Public URL recheck is unavailable in this context; confirm ${target.urls.join(", ")} serves the ${target.branch} deployment.`
    );
  }

  const inconclusiveDetails = [];
  for (const url of target.urls) {
    let rootResponse;
    try {
      rootResponse = await fetchImpl(url, {
        method: "GET",
        redirect: "follow",
        signal: AbortSignal.timeout(10000)
      });
    } catch (error) {
      return verifyFail(`Could not reach ${url}: ${error.message}`);
    }
    const rootStatus = rootResponse?.status;
    await cancelResponseBody(rootResponse);
    if (
      !Number.isInteger(rootStatus) ||
      rootStatus < 200 ||
      rootStatus >= 400
    ) {
      return verifyFail(
        `${url} returned HTTP ${Number.isInteger(rootStatus) ? rootStatus : "unknown"}; finish the provider setup and wait for the first deploy.`
      );
    }

    const markerUrl = new URL(policy.markerFile, url);
    markerUrl.searchParams.set("setup", String(Date.now()));
    try {
      const markerResponse = await fetchImpl(markerUrl.href, {
        method: "GET",
        redirect: "follow",
        signal: AbortSignal.timeout(10000)
      });
      const markerStatus = markerResponse?.status;
      const markerText =
        typeof markerResponse?.text === "function"
          ? await markerResponse.text()
          : "";
      let marker = null;
      try {
        marker = JSON.parse(markerText);
      } catch {
        marker = null;
      }
      if (
        markerStatus !== 200 ||
        marker?.version !== 1 ||
        typeof marker?.commit !== "string" ||
        !/^[0-9a-f]{40}$/i.test(marker.commit)
      ) {
        inconclusiveDetails.push(
          `${url} is live, but ${policy.markerFile} was not verified yet`
        );
      }
    } catch (error) {
      inconclusiveDetails.push(
        `${url} is live, but ${policy.markerFile} could not be checked: ${error.message}`
      );
    }
  }

  if (inconclusiveDetails.length > 0) {
    return verifyInconclusive(
      `${inconclusiveDetails.join("; ")}. Confirm the production branch is ${target.branch}, then mark done or recheck after the first deploy.`
    );
  }
  return verifyPass(
    `${target.urls.join(", ")} is live and serves a valid ${policy.markerFile}.`
  );
}

async function ghApiJson(run, endpoint) {
  let result;
  try {
    result = await run("gh", ["api", endpoint], {
      check: false,
      timeoutMs: 30000
    });
  } catch (error) {
    return { ok: false, notFound: false, detail: error.message };
  }
  const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  if (result.code !== 0) {
    const detail =
      output
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find(Boolean) ?? `gh exited with code ${result.code}`;
    return {
      ok: false,
      notFound: /\b404\b|not found/i.test(output),
      detail
    };
  }
  try {
    return { ok: true, data: JSON.parse(result.stdout) };
  } catch (error) {
    return {
      ok: false,
      notFound: false,
      detail: `gh returned invalid JSON: ${error.message}`
    };
  }
}

async function verifyPagesCheckpoint(checkpoint, config, environment, policy, run) {
  const target = config.targets[checkpoint.role];
  if (target === undefined) {
    return verifyFail("No Pages target is configured.");
  }
  if (
    target.deployWorkflow !== undefined &&
    !(environment.workflows ?? []).includes(target.deployWorkflow)
  ) {
    return verifyFail(
      `Deploy workflow ${target.deployWorkflow} is missing from the repository.`
    );
  }
  const slug = environment.repository?.slug;
  if (typeof slug !== "string" || slug === "" || typeof run !== "function") {
    return verifyInconclusive(
      `Repository settings cannot be inspected from this clone; confirm Actions, the Pages source, and the ${HOST_WORD}-pages environment.`
    );
  }

  const actions = await ghApiJson(run, `repos/${slug}/actions/permissions`);
  if (!actions.ok) {
    return verifyInconclusive(
      `Could not inspect Actions settings with gh: ${actions.detail}. Confirm the settings manually, then mark done.`
    );
  }
  if (actions.data?.enabled !== true) {
    return verifyFail("Actions are disabled for this repository.");
  }

  const pages = await ghApiJson(run, `repos/${slug}/pages`);
  if (!pages.ok) {
    return pages.notFound
      ? verifyFail("Pages is not configured yet for this repository.")
      : verifyInconclusive(
          `Could not inspect Pages settings with gh: ${pages.detail}. Confirm the settings manually, then mark done.`
        );
  }
  if (target.deployWorkflow !== undefined) {
    if (pages.data?.build_type !== "workflow") {
      return verifyFail(
        "Pages Build and deployment Source is not set to Actions."
      );
    }
  } else if (
    pages.data?.build_type !== "legacy" ||
    pages.data?.source?.branch !== target.branch ||
    pages.data?.source?.path !== "/"
  ) {
    return verifyFail(
      `Pages source is not branch ${target.branch} with folder / (root).`
    );
  }
  if (typeof pages.data?.html_url === "string" && pages.data.html_url !== "") {
    const pagesUrl = pages.data.html_url.endsWith("/")
      ? pages.data.html_url
      : `${pages.data.html_url}/`;
    if (!target.urls.includes(pagesUrl)) {
      return verifyFail(
        `Pages public URL is ${pagesUrl}, not the configured ${target.urls.join(", ")}.`
      );
    }
  }

  const environmentName = `${HOST_WORD}-pages`;
  const deploymentEnvironment = await ghApiJson(
    run,
    `repos/${slug}/environments/${environmentName}`
  );
  if (!deploymentEnvironment.ok) {
    return deploymentEnvironment.notFound
      ? verifyFail(`The ${environmentName} environment does not exist yet.`)
      : verifyInconclusive(
          `Could not inspect the ${environmentName} environment with gh: ${deploymentEnvironment.detail}. Confirm it manually, then mark done.`
        );
  }
  const branchPolicy = deploymentEnvironment.data?.deployment_branch_policy;
  if (branchPolicy === null || branchPolicy === undefined) {
    return verifyFail(
      `The ${environmentName} environment allows all branches; restrict it to ${target.branch}.`
    );
  }
  if (
    branchPolicy.protected_branches === true &&
    branchPolicy.custom_branch_policies !== true
  ) {
    return verifyInconclusive(
      `The ${environmentName} environment allows protected branches only; confirm ${target.branch} can deploy, then mark done.`
    );
  }
  if (branchPolicy.custom_branch_policies === true) {
    const policies = await ghApiJson(
      run,
      `repos/${slug}/environments/${environmentName}/deployment-branch-policies`
    );
    if (!policies.ok) {
      return verifyInconclusive(
        `Could not inspect ${environmentName} branch policies with gh: ${policies.detail}. Confirm them manually, then mark done.`
      );
    }
    const names = (policies.data?.branch_policies ?? [])
      .map((entry) => entry?.name)
      .filter((name) => typeof name === "string");
    if (!names.includes(target.branch) && !names.includes("*")) {
      return verifyFail(
        `The ${environmentName} environment does not allow deployment branch ${target.branch}.`
      );
    }
    const mainBranch = config.targets.main.branch;
    if (mainBranch !== target.branch && names.includes(mainBranch)) {
      return verifyFail(
        `The ${environmentName} environment also allows ${mainBranch}; remove it unless you intentionally publish from ${mainBranch}.`
      );
    }
  }

  return verifyPass(
    `Actions, Pages source, and the ${environmentName} environment match the config.`
  );
}

async function gitCheckpointResult(run, args) {
  try {
    return await run("git", args, { check: false, timeoutMs: 30000 });
  } catch (error) {
    return { code: 1, stdout: "", stderr: error.message };
  }
}

async function verifyConfigCommittedCheckpoint(config, environment, policy, run) {
  if (typeof run !== "function") {
    return verifyInconclusive(
      `Git state cannot be inspected in this context; confirm ${policy.configPath} is committed, pushed, and merged into ${config.targets.main.branch}.`
    );
  }
  const mainBranch = config.targets.main.branch;
  await gitCheckpointResult(run, ["fetch", "--quiet", "origin", mainBranch]);
  const branchResult = await gitCheckpointResult(run, [
    "symbolic-ref",
    "--quiet",
    "--short",
    "HEAD"
  ]);
  const currentBranch =
    branchResult.code === 0
      ? branchResult.stdout.trim() || environment.currentBranch
      : environment.currentBranch;
  if (
    typeof currentBranch === "string" &&
    currentBranch !== "" &&
    currentBranch !== mainBranch
  ) {
    await gitCheckpointResult(run, [
      "fetch",
      "--quiet",
      "origin",
      currentBranch
    ]);
  }

  const status = await gitCheckpointResult(run, [
    "status",
    "--porcelain",
    "--",
    policy.configPath
  ]);
  if (status.code !== 0) {
    return verifyInconclusive(
      `Could not inspect git status for ${policy.configPath}: ${status.stderr.trim() || "git status failed"}.`
    );
  }
  if (status.stdout.trim() !== "") {
    return verifyFail(
      `${policy.configPath} has uncommitted changes (${status.stdout.trim().split(/\r?\n/)[0]}).`
    );
  }
  const tracked = await gitCheckpointResult(run, [
    "ls-files",
    "--error-unmatch",
    "--",
    policy.configPath
  ]);
  if (tracked.code !== 0) {
    return verifyFail(`${policy.configPath} is not tracked yet.`);
  }
  const committed = await gitCheckpointResult(run, [
    "show",
    `HEAD:${policy.configPath}`
  ]);
  if (committed.code !== 0) {
    return verifyFail(`${policy.configPath} is not committed in HEAD yet.`);
  }
  try {
    const committedConfig = parseDeploymentConfig(committed.stdout, policy);
    if (
      formatDeploymentConfig(committedConfig, policy) !==
      formatDeploymentConfig(config, policy)
    ) {
      return verifyFail(
        `The committed ${policy.configPath} differs from the wizard config.`
      );
    }
  } catch (error) {
    return verifyFail(
      `The committed ${policy.configPath} is invalid: ${error.message}`
    );
  }

  for (const ref of [`origin/${mainBranch}`, mainBranch]) {
    const contained = await gitCheckpointResult(run, [
      "merge-base",
      "--is-ancestor",
      "HEAD",
      ref
    ]);
    if (contained.code === 0) {
      return verifyPass(
        `${policy.configPath} is committed and contained in ${ref}.`
      );
    }
  }

  const upstream = await gitCheckpointResult(run, [
    "rev-parse",
    "--abbrev-ref",
    "--symbolic-full-name",
    "@{upstream}"
  ]);
  const upstreamName =
    upstream.code === 0 ? upstream.stdout.trim() : "";
  if (upstreamName !== "") {
    const pushed = await gitCheckpointResult(run, [
      "merge-base",
      "--is-ancestor",
      "HEAD",
      upstreamName
    ]);
    if (pushed.code === 0) {
      return verifyFail(
        `${policy.configPath} is committed and pushed to ${upstreamName}; merge it into ${mainBranch} before the first release.`
      );
    }
    return verifyFail(
      `${policy.configPath} is committed locally but not pushed to ${upstreamName}.`
    );
  }
  return verifyFail(
    `${policy.configPath} is committed locally; push ${currentBranch ?? "the current branch"} and merge it into ${mainBranch} before the first release.`
  );
}

export async function verifyManualCheckpoint(checkpoint, options = {}) {
  const policy = options.policy ?? POLICY;
  assertPolicy(policy);
  const config = options.config;
  const environment = options.environment ?? {};
  switch (checkpoint.verify?.kind) {
    case "public-url":
      return verifyPublicUrlCheckpoint(
        checkpoint,
        config,
        policy,
        options.fetchImpl
      );
    case `${HOST_WORD}-pages`:
      return verifyPagesCheckpoint(
        checkpoint,
        config,
        environment,
        policy,
        options.run
      );
    case "config-committed":
      return verifyConfigCommittedCheckpoint(
        config,
        environment,
        policy,
        options.run
      );
    default:
      return verifyInconclusive(
        "No automatic recheck is available for this checkpoint."
      );
  }
}

async function probeConfigUrls(config, fetchImpl) {
  if (typeof fetchImpl !== "function") {
    throw new SetupError("URL probing requires a fetch implementation.", {
      code: "PROBE_UNAVAILABLE"
    });
  }
  const results = [];
  for (const [role, target] of Object.entries(config.targets)) {
    for (const url of target.urls ?? []) {
      try {
        const response = await fetchImpl(url, {
          method: "GET",
          redirect: "follow",
          signal: AbortSignal.timeout(10000)
        });
        const status = response?.status;
        await response?.body?.cancel?.().catch(() => {});
        results.push(
          Object.freeze({
            role,
            url,
            status: Number.isInteger(status) ? status : null,
            ok: Number.isInteger(status) && status >= 200 && status < 400
          })
        );
      } catch (error) {
        results.push(
          Object.freeze({
            role,
            url,
            status: null,
            ok: false,
            error: error.message
          })
        );
      }
    }
  }
  return Object.freeze(results);
}

function summarizeCheckpointProgress(progress, checkpoints) {
  const results = checkpoints.map((checkpoint) => ({
    id: checkpoint.id,
    title: checkpoint.title,
    status: progress.checkpoints[checkpoint.id]?.status ?? "pending",
    detail: progress.checkpoints[checkpoint.id]?.detail ?? null
  }));
  return Object.freeze({
    complete: results.filter((result) => result.status === "complete").length,
    skipped: results.filter((result) => result.status === "skipped").length,
    pending: results.filter((result) => result.status === "pending").length,
    results: Object.freeze(results.map((result) => Object.freeze(result)))
  });
}

async function clearCheckpointProgress(environment) {
  try {
    return await clearSetupProgress({ environment });
  } catch (error) {
    throw new SetupError(
      `Saved checkpoint progress could not be cleared: ${error.message}`,
      {
        code: "SETUP_PROGRESS_CLEAR_FAILED",
        exitCode: 1,
        instructions: [
          `Check permissions for ${setupProgressPath(environment)}, then rerun.`
        ],
        cause: error
      }
    );
  }
}

async function loadCheckpointProgress(options) {
  const { environment, policy } = options;
  const progressPath = setupProgressPath(environment);
  if (options.restart) {
    await clearCheckpointProgress(environment);
    return null;
  }
  try {
    return await loadSetupProgress({ environment, policy });
  } catch (error) {
    if (error instanceof SetupProgressError) {
      throw new SetupError(error.message, {
        code: "SETUP_PROGRESS_INVALID",
        instructions: [
          `Rerun with --restart-checkpoints to discard ${progressPath}.`,
          "Or fix the saved progress file, then resume."
        ],
        cause: error
      });
    }
    throw new SetupError(
      `Saved checkpoint progress could not be read: ${error.message}`,
      {
        code: "SETUP_PROGRESS_READ_FAILED",
        exitCode: 1,
        instructions: [
          `Check permissions for ${progressPath}, then rerun.`,
          "Or rerun with --restart-checkpoints to discard it."
        ],
        cause: error
      }
    );
  }
}

async function runCheckpointFlow(options) {
  const { config, environment, policy, ask, write, style } = options;
  const checkpoints = buildManualCheckpoints({ config, environment, policy });
  const progress = reconcileSetupProgress(options.progress ?? null, {
    config,
    checkpoints,
    draftConfig: null,
    policy,
    now: options.now
  });
  const progressPath = setupProgressPath(environment);
  const save = async (nextProgress) => {
    try {
      await saveSetupProgress({ environment, progress: nextProgress });
    } catch (error) {
      throw new SetupError(
        `Checkpoint progress could not be saved: ${error.message}`,
        {
          code: "SETUP_PROGRESS_SAVE_FAILED",
          exitCode: 1,
          instructions: [
            `Check permissions for ${progressPath}, then resume.`,
            "Or rerun with --skip-checkpoints for config-only setup."
          ],
          cause: error
        }
      );
    }
  };

  await save(progress);
  write(`\n${style.bold("Manual checkpoints")}\n`);
  write(
    "The wizard will wait at each step it cannot perform, then recheck automatically.\n"
  );
  write(`Progress: ${progressPath}\n`);
  write("Resume later with npm run setup:maintainer -- --resume.\n");

  const result = await runManualCheckpoints({
    checkpoints,
    progress,
    ask,
    write,
    style,
    now: options.now,
    verify: (checkpoint) =>
      verifyManualCheckpoint(checkpoint, {
        config,
        environment,
        policy,
        run: options.run,
        fetchImpl: options.fetchImpl
      }),
    save
  });

  let progressCleared = false;
  if (
    result.outcome === "complete" &&
    result.summary.skipped === 0 &&
    result.summary.pending === 0
  ) {
    await clearCheckpointProgress(environment);
    progressCleared = true;
  }
  return Object.freeze({
    ...result,
    progressPath: progressCleared ? null : progressPath,
    progressCleared
  });
}

async function askChoice(options) {
  const aliases = {
    resume: "r",
    edit: "e",
    start: "s",
    quit: "q",
    discard: "d"
  };
  while (true) {
    const answer = await options.ask(options.prompt);
    if (answer === null || answer === undefined) {
      return null;
    }
    const rawChoice = String(answer).trim().toLowerCase();
    const choice =
      rawChoice === "" ? options.defaultChoice : (aliases[rawChoice] ?? rawChoice);
    if (options.choices.includes(choice)) {
      return choice;
    }
    options.write(
      `${options.style.warn("[!]")} Enter ${options.choices.join(", ")}.\n`
    );
  }
}

async function runInteractiveSetup(options) {
  const { args, policy, ask, write, style, writeResult } = options;
  let environment = options.environment;
  const checkpointsEnabled = !args.skipCheckpoints;
  let progress = checkpointsEnabled
    ? await loadCheckpointProgress({
        environment,
        policy,
        restart: args.restartCheckpoints
      })
    : null;
  let candidate = null;
  let candidateReady = false;
  let initialConfig = null;
  let changed = false;
  let changes = Object.freeze([]);
  let warnings = Object.freeze([]);
  let unchanged = false;
  let editingFromCheckpoints = false;
  let resumedOnly = args.mode === "checkpoints";

  const writePaused = (config, summary) => {
    writeResult({
      type: "setup:paused",
      message: "Setup paused. Checkpoint progress saved.",
      configPath: policy.configPath,
      config,
      configText: formatDeploymentConfig(config, policy),
      changed: false,
      changes: Object.freeze([]),
      warnings: configWarnings(config, environment, policy),
      checkpoints: summary,
      progressPath: setupProgressPath(environment),
      nextSteps: nextSteps(config, policy, { resumeCheckpoints: true })
    });
    return 0;
  };

  if (args.mode === "checkpoints") {
    if (environment.existingConfig !== null) {
      candidate = environment.existingConfig;
      candidateReady = true;
      unchanged = true;
    } else if (progress !== null) {
      write(
        `${style.warn("[!]")} The deployment config is missing or invalid, so the wizard will reopen the saved config for review.\n`
      );
      initialConfig = progress.draftConfig ?? progress.config;
      resumedOnly = false;
    } else if (environment.existingConfigText === null) {
      throw new SetupError(
        `Deployment config is missing: ${policy.configPath}.`,
        {
          code: "CONFIG_MISSING",
          instructions: [
            "Run npm run setup:maintainer to create it and start checkpoints.",
            "Commit the config on the source branch."
          ]
        }
      );
    } else {
      throw new SetupError(environment.existingConfigError.message, {
        code: "CONFIG_INVALID",
        issues: environment.existingConfigError.issues ?? [],
        instructions: [
          "Run npm run setup:maintainer to replace the invalid config after review."
        ],
        cause: environment.existingConfigError
      });
    }
  } else if (progress !== null && checkpointsEnabled) {
    const checkpoints = buildManualCheckpoints({
      config: progress.config,
      environment,
      policy
    });
    const summary = summarizeCheckpointProgress(progress, checkpoints);
    const existingMatches =
      environment.existingConfig !== null &&
      configFingerprint(environment.existingConfig, policy) ===
        progress.configFingerprint;
    write(
      `Saved checkpoint progress found: ${summary.complete} complete, ${summary.skipped} skipped, ${summary.pending} pending.\n`
    );
    write(`Progress: ${setupProgressPath(environment)}\n`);
    if (existingMatches) {
      const choice = await askChoice({
        ask,
        write,
        style,
        prompt:
          "Choose [r] resume checkpoints, [e] edit config, [s] start checkpoints over, or [q] quit [r]: ",
        choices: ["r", "e", "s", "q"],
        defaultChoice: "r"
      });
      if (choice === null || choice === "q") {
        return writePaused(environment.existingConfig, summary);
      }
      if (choice === "r") {
        candidate = environment.existingConfig;
        candidateReady = true;
        unchanged = true;
        resumedOnly = true;
      } else if (choice === "s") {
        await clearCheckpointProgress(environment);
        progress = null;
        candidate = environment.existingConfig;
        candidateReady = true;
        unchanged = true;
        resumedOnly = true;
      } else {
        initialConfig = environment.existingConfig;
      }
    } else {
      write(
        `${style.warn("[!]")} Saved checkpoint progress does not match the current config.\n`
      );
      const choice = await askChoice({
        ask,
        write,
        style,
        prompt:
          "Choose [e] edit config, [d] discard saved progress and edit, or [q] quit [e]: ",
        choices: ["e", "d", "q"],
        defaultChoice: "e"
      });
      if (choice === null || choice === "q") {
        return writePaused(progress.config, summary);
      }
      if (choice === "d") {
        await clearCheckpointProgress(environment);
        progress = null;
        initialConfig = environment.existingConfig;
      } else {
        initialConfig =
          environment.existingConfig ?? progress.draftConfig ?? progress.config;
      }
    }
  }

  while (true) {
    if (!candidateReady) {
      let interactiveResult;
      try {
        interactiveResult = await collectInteractive({
          ask,
          write,
          environment,
          policy,
          style,
          initialConfig,
          checkpointsEnabled
        });
      } catch (error) {
        if (
          error instanceof SetupError &&
          error.code === "SETUP_ABORTED" &&
          progress !== null
        ) {
          const config =
            initialConfig ?? progress.draftConfig ?? progress.config;
          const checkpoints = buildManualCheckpoints({
            config: progress.config,
            environment,
            policy
          });
          return writePaused(
            config,
            summarizeCheckpointProgress(progress, checkpoints)
          );
        }
        throw error;
      }

      candidate = interactiveResult.config;
      warnings = interactiveResult.warnings;
      if (interactiveResult.cancelled) {
        writeResult({
          type: "setup:cancelled",
          message: editingFromCheckpoints
            ? "Edit cancelled. No config was written; checkpoint progress was preserved."
            : "Setup cancelled. No config was written.",
          configPath: policy.configPath,
          config: candidate,
          warnings,
          progressPath:
            progress === null ? null : setupProgressPath(environment),
          nextSteps:
            progress === null
              ? []
              : nextSteps(candidate, policy, { resumeCheckpoints: true })
        });
        return 0;
      }

      assertConfigDeployable(candidate, environment, policy);
      changes = diffConfig(environment.existingConfig, candidate, policy);
      unchanged =
        environment.existingConfig !== null &&
        formatDeploymentConfig(environment.existingConfig, policy) ===
          formatDeploymentConfig(candidate, policy);
      changed = false;
      if (!unchanged) {
        await writeConfigAtomic(environment.root, candidate, policy);
        changed = true;
        environment = Object.freeze({
          ...environment,
          existingConfigText: formatDeploymentConfig(candidate, policy),
          existingConfig: candidate,
          existingConfigError: null
        });
      }
      candidateReady = true;
    } else {
      assertConfigDeployable(candidate, environment, policy);
      warnings = configWarnings(candidate, environment, policy);
      changes = diffConfig(environment.existingConfig, candidate, policy);
      unchanged = true;
      changed = false;
    }

    if (!checkpointsEnabled) {
      writeResult({
        type: "setup:complete",
        message: unchanged
          ? `Deployment config is already up to date: ${policy.configPath}.`
          : `Wrote deployment config: ${policy.configPath}. Changes: ${changes.join("; ")}.`,
        configPath: policy.configPath,
        config: candidate,
        configText: formatDeploymentConfig(candidate, policy),
        changed,
        changes,
        warnings,
        nextSteps: nextSteps(candidate, policy)
      });
      return 0;
    }

    const checkpointResult = await runCheckpointFlow({
      config: candidate,
      environment,
      policy,
      ask,
      write,
      style,
      progress,
      run: options.run,
      fetchImpl: options.fetchImpl,
      now: options.now
    });
    progress = checkpointResult.progress;

    if (checkpointResult.outcome === "edit") {
      editingFromCheckpoints = true;
      initialConfig = candidate;
      candidateReady = false;
      resumedOnly = false;
      continue;
    }

    const summary = checkpointResult.summary;
    const allComplete = summary.skipped === 0 && summary.pending === 0;
    const configMessage = changed
      ? `Wrote deployment config: ${policy.configPath}. Changes: ${changes.join("; ")}.`
      : unchanged && !resumedOnly
        ? `Deployment config is already up to date: ${policy.configPath}.`
        : "";
    let type;
    let message;
    if (checkpointResult.outcome === "paused") {
      type = "setup:paused";
      message = [configMessage, "Setup paused. Checkpoint progress saved."]
        .filter(Boolean)
        .join(" ");
    } else if (allComplete) {
      type = "setup:complete";
      message = [configMessage, "Manual checkpoints complete."]
        .filter(Boolean)
        .join(" ");
    } else {
      type = "setup:complete";
      message = [
        configMessage,
        `Setup finished with ${summary.skipped} skipped checkpoint${summary.skipped === 1 ? "" : "s"}.`
      ]
        .filter(Boolean)
        .join(" ");
    }

    writeResult({
      type,
      message,
      configPath: policy.configPath,
      config: candidate,
      configText: formatDeploymentConfig(candidate, policy),
      changed,
      changes,
      warnings,
      checkpoints: summary,
      progressPath: checkpointResult.progressPath,
      nextSteps: nextSteps(candidate, policy, {
        checkpointsComplete: allComplete,
        resumeCheckpoints: !allComplete
      })
    });
    return 0;
  }
}

function makeStyle(enabled) {
  const wrap = (code) => (text) =>
    enabled ? `\u001b[${code}m${text}\u001b[0m` : text;
  return Object.freeze({
    bold: wrap("1"),
    ok: wrap("32"),
    warn: wrap("33"),
    error: wrap("31")
  });
}

function createAsk({ stdin, stderr, interactive }) {
  const readline = createInterface({
    input: stdin,
    output: stderr,
    terminal: interactive && typeof stdin.setRawMode === "function"
  });
  let closed = false;
  readline.on("close", () => {
    closed = true;
  });
  return {
    async ask(question) {
      if (closed) {
        return null;
      }
      return Promise.race([
        readline.question(question),
        new Promise((resolve) => readline.once("close", () => resolve(null)))
      ]);
    },
    close() {
      readline.close();
    }
  };
}

export async function runSetupMaintainerCli(options = {}) {
  const policy = options.policy ?? POLICY;
  const argv = options.argv ?? process.argv.slice(2);
  const cwd = options.cwd ?? process.cwd();
  const env = options.env ?? process.env;
  const stdin = options.stdin ?? process.stdin;
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;
  const interactive =
    options.interactive ?? (stdin.isTTY === true && stderr.isTTY === true);
  const color =
    options.color ??
    (stderr.isTTY === true && env.NO_COLOR === undefined && env.TERM !== "dumb");
  const style = makeStyle(color);
  let args = null;
  let askHandle = null;

  const emitJson = (payload) => {
    stdout.write(
      `${JSON.stringify({ schemaVersion: policy.jsonSchemaVersion, ...payload })}\n`
    );
  };
  const writeResult = (result) => {
    if (args.json) {
      emitJson(result);
      return;
    }
    stdout.write(`${result.message}\n`);
    if (result.config !== undefined) {
      stdout.write(`${formatConfigSummary(result.config, policy)}\n`);
    }
    for (const warning of result.warnings ?? []) {
      stdout.write(`[!] ${warning}\n`);
    }
    for (const check of result.checks ?? []) {
      const marker =
        check.status === "ok" ? "[ok]" : check.status === "warn" ? "[!]" : "[x]";
      stdout.write(`${marker} ${check.label}: ${check.detail}\n`);
    }
    for (const checkpoint of result.checkpoints?.results ?? []) {
      const marker =
        checkpoint.status === "complete"
          ? "[ok]"
          : checkpoint.status === "skipped"
            ? "[!]"
            : "[ ]";
      stdout.write(
        `${marker} Checkpoint ${checkpoint.title}: ${checkpoint.status}${checkpoint.detail ? ` - ${checkpoint.detail}` : ""}\n`
      );
    }
    if (result.progressPath !== undefined && result.progressPath !== null) {
      stdout.write(`Checkpoint progress: ${result.progressPath}\n`);
    }
    if (result.configText !== undefined && result.type !== "setup:print") {
      stdout.write(`\n${result.configText}`);
    }
    if ((result.nextSteps ?? []).length > 0) {
      stdout.write("Next steps:\n");
      result.nextSteps.forEach((step, index) => {
        stdout.write(`${index + 1}. ${step}\n`);
      });
    }
  };

  try {
    args = parseSetupArgs(argv, policy);
    if (args.mode === "help") {
      stdout.write(formatSetupHelp(policy));
      return 0;
    }
    const environment =
      options.environment ??
      (await detectEnvironment({
        cwd,
        env,
        policy,
        run: options.run,
        readFileImpl: options.readFileImpl,
        readdirImpl: options.readdirImpl
      }));

    if (args.mode === "print" || args.mode === "check") {
      if (environment.existingConfigText === null) {
        throw new SetupError(
          `Deployment config is missing: ${policy.configPath}.`,
          {
            code: "CONFIG_MISSING",
            instructions: [
              "Run npm run setup:maintainer to create it.",
              "Commit the config on the source branch."
            ]
          }
        );
      }
      if (environment.existingConfig === null) {
        throw new SetupError(environment.existingConfigError.message, {
          code: "CONFIG_INVALID",
          issues: environment.existingConfigError.issues ?? [],
          instructions: [
            "Run npm run setup:maintainer to replace the invalid config after review."
          ],
          cause: environment.existingConfigError
        });
      }
      const config = environment.existingConfig;
      const configText = formatDeploymentConfig(config, policy);
      if (args.mode === "print") {
        if (args.json) {
          emitJson({
            type: "setup:print",
            configPath: policy.configPath,
            config,
            configText
          });
        } else {
          stdout.write(configText);
        }
        return 0;
      }

      const checks = [
        {
          status: "ok",
          label: "Config",
          detail: `${policy.configPath} is valid`
        }
      ];
      let failed = false;
      for (const [role, target] of Object.entries(config.targets)) {
        if (target.deployWorkflow !== undefined) {
          const exists = environment.workflows.includes(target.deployWorkflow);
          checks.push({
            status: exists ? "ok" : "error",
            label: `${role} workflow`,
            detail: exists
              ? `${target.deployWorkflow} exists`
              : `${target.deployWorkflow} is missing`
          });
          failed ||= !exists;
        }
      }
      if (environment.branchesKnown) {
        const branches = branchSet(environment);
        const mainExists = branches.has(config.targets.main.branch);
        checks.push({
          status: mainExists ? "ok" : "error",
          label: "Main branch",
          detail: mainExists
            ? `${config.targets.main.branch} found`
            : `${config.targets.main.branch} not found locally or on origin`
        });
        failed ||= !mainExists;
        for (const warning of configWarnings(config, environment, policy)) {
          checks.push({ status: "warn", label: "Deployment branch", detail: warning });
        }
      } else {
        checks.push({
          status: "warn",
          label: "Branches",
          detail: "branch presence could not be determined"
        });
      }
      let probes = [];
      if (args.probe) {
        probes = await probeConfigUrls(
          config,
          options.fetchImpl ?? globalThis.fetch
        );
        for (const probe of probes) {
          checks.push({
            status: probe.ok ? "ok" : "error",
            label: `${probe.role} URL`,
            detail: probe.ok
              ? `${probe.url} returned HTTP ${probe.status}`
              : `${probe.url} failed${probe.status === null ? `: ${probe.error}` : ` with HTTP ${probe.status}`}`
          });
          failed ||= !probe.ok;
        }
      }
      const result = {
        type: "setup:check",
        message: failed
          ? "Deployment config check failed."
          : "Deployment config check passed.",
        configPath: policy.configPath,
        config,
        checks: Object.freeze(checks),
        probes,
        warnings: configWarnings(config, environment, policy),
        nextSteps: failed ? [] : nextSteps(config, policy)
      };
      writeResult(result);
      return failed ? 2 : 0;
    }

    if (!args.hasConfigFlags) {
      if (!interactive && options.ask === undefined) {
        throw new SetupError(
          "Interactive setup requires a terminal, or explicit target flags.",
          {
            code: "INTERACTIVE_TERMINAL_REQUIRED",
            instructions: [
              "Run npm run setup:maintainer in a terminal.",
              "Resume saved checkpoints with npm run setup:maintainer -- --resume.",
              "For agents and CI, pass target flags with --dry-run or --yes.",
              "Run npm run setup:maintainer -- --help for examples."
            ]
          }
        );
      }
      askHandle =
        options.ask === undefined
          ? createAsk({ stdin, stderr, interactive })
          : { ask: options.ask, close() {} };
      const checkpointRun =
        options.run ??
        (options.environment === undefined
          ? createCommandRunner({ cwd: environment.root, env })
          : null);
      const checkpointFetch =
        options.fetchImpl ??
        (options.environment === undefined ? globalThis.fetch : null);
      return await runInteractiveSetup({
        args,
        environment,
        policy,
        ask: askHandle.ask,
        write: (text) => stderr.write(text),
        style,
        writeResult,
        run: checkpointRun,
        fetchImpl: checkpointFetch,
        now: options.now
      });
    }

    const candidate = buildConfigFromArgs(args, policy);
    assertConfigDeployable(candidate, environment, policy);
    const warnings = configWarnings(candidate, environment, policy);
    const changes = diffConfig(environment.existingConfig, candidate, policy);
    const unchanged =
      environment.existingConfig !== null &&
      formatDeploymentConfig(environment.existingConfig, policy) ===
        formatDeploymentConfig(candidate, policy);
    const configText = formatDeploymentConfig(candidate, policy);

    if (unchanged) {
      writeResult({
        type: "setup:complete",
        message: `Deployment config is already up to date: ${policy.configPath}.`,
        configPath: policy.configPath,
        config: candidate,
        configText,
        changed: false,
        changes,
        warnings,
        nextSteps: nextSteps(candidate, policy)
      });
      return 0;
    }
    if (args.dryRun) {
      writeResult({
        type: "setup:dry-run",
        message: `Dry run only. No config was written. Changes: ${changes.join("; ")}.`,
        configPath: policy.configPath,
        config: candidate,
        configText,
        changed: false,
        changes,
        warnings,
        nextSteps: [
          "Rerun with --yes to write this config.",
          ...nextSteps(candidate, policy)
        ]
      });
      return 0;
    }
    if (environment.existingConfigText !== null && !args.force) {
      throw new SetupError(
        `Deployment config already exists: ${policy.configPath}.`,
        {
          code: "CONFIG_EXISTS",
          instructions: [
            "Run the interactive wizard to review and edit it.",
            "Or rerun with --force --yes to replace it.",
            "Use --dry-run first to preview the replacement."
          ]
        }
      );
    }
    if (!args.yes) {
      throw new SetupError("Non-interactive setup requires --yes to write.", {
        code: "CONFIRMATION_REQUIRED",
        instructions: [
          "Preview with --dry-run, then rerun with --yes.",
          environment.existingConfigText === null
            ? "No config exists yet."
            : "Add --force because a config already exists."
        ]
      });
    }

    await writeConfigAtomic(environment.root, candidate, policy);
    writeResult({
      type: "setup:complete",
      message: `Wrote deployment config: ${policy.configPath}. Changes: ${changes.join("; ")}.`,
      configPath: policy.configPath,
      config: candidate,
      configText,
      changed: true,
      changes,
      warnings,
      nextSteps: nextSteps(candidate, policy)
    });
    return 0;
  } catch (error) {
    const failure =
      error instanceof SetupError
        ? error
        : new SetupError(`Setup failed: ${error.message}`, {
            code: "SETUP_FAILED",
            exitCode: 1,
            instructions: [
              "No config write was confirmed. Fix the error, then rerun.",
              "Run with --check to inspect the current config."
            ],
            cause: error
          });
    const jsonRequested =
      args?.json === true ||
      argv.some((arg) => arg === "--json" || arg.startsWith("--json="));
    if (jsonRequested) {
      emitJson({
        type: "setup:failed",
        code: failure.code,
        exitCode: failure.exitCode,
        message: failure.message,
        issues: failure.issues,
        instructions: failure.instructions
      });
    } else {
      stderr.write(`${style.error("[x]")} ${failure.message}\n`);
      if (failure.instructions.length > 0) {
        stderr.write("What to do:\n");
        failure.instructions.forEach((instruction, index) => {
          stderr.write(`${index + 1}. ${instruction}\n`);
        });
      }
      if (env.SETUP_DEBUG === "1" && failure.cause?.stack) {
        stderr.write(`${failure.cause.stack}\n`);
      }
    }
    return failure.exitCode;
  } finally {
    askHandle?.close();
  }
}
