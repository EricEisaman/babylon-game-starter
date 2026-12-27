import { branchNameError } from "./config.mjs";
import { POLICY } from "./policy.mjs";

export class ArgsError extends Error {
  constructor(issues) {
    super(
      ["Invalid release arguments:", ...issues.map((issue) => `- ${issue}`)].join(
        "\n"
      )
    );
    this.name = "ArgsError";
    this.code = "ARGUMENT_INVALID";
    this.issues = Object.freeze([...issues]);
  }
}

export function parseDeploymentBranches(value, policy = POLICY) {
  const issues = [];
  if (typeof value !== "string" || value.trim() === "") {
    throw new ArgsError([
      "--deployment-branches must use role=branch pairs separated by commas."
    ]);
  }

  const parsed = {};
  for (const entry of value.split(",")) {
    const trimmed = entry.trim();
    const equalsIndex = trimmed.indexOf("=");
    if (trimmed === "" || equalsIndex < 1) {
      issues.push(
        "--deployment-branches entries must use role=branch format."
      );
      continue;
    }
    const role = trimmed.slice(0, equalsIndex).trim();
    const branch = trimmed.slice(equalsIndex + 1).trim();
    if (!Object.hasOwn(policy.roles, role)) {
      issues.push(`--deployment-branches contains unknown role: ${role}.`);
      continue;
    }
    if (Object.hasOwn(parsed, role)) {
      issues.push(`--deployment-branches repeats role: ${role}.`);
      continue;
    }
    const branchError = branchNameError(branch, policy);
    if (branchError !== null) {
      issues.push(`--deployment-branches ${role} branch ${branchError}`);
      continue;
    }
    parsed[role] = branch;
  }

  if (!Object.hasOwn(parsed, "main")) {
    issues.push("--deployment-branches must include main.");
  }
  if (issues.length > 0) {
    throw new ArgsError(issues);
  }

  const ordered = {};
  for (const role of Object.keys(policy.roles)) {
    if (Object.hasOwn(parsed, role)) {
      ordered[role] = parsed[role];
    }
  }
  return Object.freeze(ordered);
}

export function assertDeploymentBranchesMatchConfig(
  deploymentBranches,
  config
) {
  const issues = [];
  if (deploymentBranches === null || typeof deploymentBranches !== "object") {
    throw new ArgsError(["--deployment-branches is required."]);
  }
  for (const [role, target] of Object.entries(config.targets)) {
    if (!Object.hasOwn(deploymentBranches, role)) {
      issues.push(`--deployment-branches is missing role: ${role}.`);
    } else if (deploymentBranches[role] !== target.branch) {
      issues.push(
        `--deployment-branches ${role} must equal config branch ${target.branch}.`
      );
    }
  }
  for (const role of Object.keys(deploymentBranches)) {
    if (!Object.hasOwn(config.targets, role)) {
      issues.push(`--deployment-branches contains unconfigured role: ${role}.`);
    }
  }
  if (issues.length > 0) {
    throw new ArgsError(issues);
  }
  return true;
}

function remoteNameError(remote) {
  if (
    typeof remote !== "string" ||
    remote.length > 100 ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(remote)
  ) {
    return "--remote must be a safe existing git remote name.";
  }
  return null;
}

function tagNameError(tag, policy) {
  if (typeof tag === "string" && tag.startsWith("refs/tags/")) {
    return "--tag must not start with refs/tags/.";
  }
  const error = branchNameError(tag, policy);
  return error === null ? null : `--tag ${error}`;
}

export function parseReleaseArgs(argv, policy = POLICY) {
  if (!Array.isArray(argv) || argv.some((arg) => typeof arg !== "string")) {
    throw new ArgsError(["Arguments must be an array of strings."]);
  }

  const issues = [];
  const seen = new Set();
  const booleanFlags = new Set(["dry-run", "yes", "json", "unlock", "help"]);
  const valueFlags = new Set(["deployment-branches", "remote", "tag"]);
  const values = {
    "deployment-branches": null,
    remote: "origin",
    tag: null
  };
  const booleans = {
    "dry-run": false,
    yes: false,
    json: false,
    unlock: false,
    help: false
  };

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
      booleans[name] = true;
      continue;
    }

    if (!valueFlags.has(name)) {
      issues.push(`Unknown argument: --${name}.`);
      continue;
    }
    if (seen.has(name)) {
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
    values[name] = value;
  }

  if (booleans.help && argv.length > 1) {
    issues.push("--help cannot be combined with other arguments.");
  }

  let deploymentBranches = null;
  if (values["deployment-branches"] === null) {
    if (!booleans.help) {
      issues.push("--deployment-branches is required.");
    }
  } else {
    try {
      deploymentBranches = parseDeploymentBranches(
        values["deployment-branches"],
        policy
      );
    } catch (error) {
      if (error instanceof ArgsError) {
        issues.push(...error.issues);
      } else {
        throw error;
      }
    }
  }

  const remoteError = remoteNameError(values.remote);
  if (remoteError !== null) {
    issues.push(remoteError);
  }
  if (values.tag !== null) {
    const tagError = tagNameError(values.tag, policy);
    if (tagError !== null) {
      issues.push(tagError);
    }
    if (booleans.unlock) {
      issues.push("--tag cannot be combined with --unlock.");
    }
  }

  if (issues.length > 0) {
    throw new ArgsError(issues);
  }

  return Object.freeze({
    mode: booleans.unlock ? "unlock" : "release",
    deploymentBranches,
    remote: values.remote,
    tag: values.tag,
    dryRun: booleans["dry-run"],
    yes: booleans.yes,
    json: booleans.json,
    help: booleans.help
  });
}
