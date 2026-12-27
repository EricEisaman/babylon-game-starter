import { POLICY } from "./policy.mjs";

export class ConfigError extends Error {
  constructor(issues) {
    super(
      ["Invalid deployment config:", ...issues.map((issue) => `- ${issue}`)].join(
        "\n"
      )
    );
    this.name = "ConfigError";
    this.code = "CONFIG_INVALID";
    this.issues = Object.freeze([...issues]);
  }
}

function freezeDeep(value) {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value)) {
      freezeDeep(child);
    }
    Object.freeze(value);
  }
  return value;
}

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export function branchNameError(branch, policy = POLICY) {
  if (typeof branch !== "string" || branch === "" || branch !== branch.trim()) {
    return "must be a non-empty branch name without surrounding spaces.";
  }
  if (branch.length > 255) {
    return "must be at most 255 characters.";
  }
  if (!/^[A-Za-z0-9._/-]+$/.test(branch)) {
    return "may contain only letters, numbers, dot, underscore, hyphen, and slash.";
  }
  if (
    branch === "HEAD" ||
    branch.startsWith("refs/") ||
    branch.startsWith(`${policy.syncBranchPrefix}/`)
  ) {
    return "must not be HEAD, a refs/ name, or a generated sync branch.";
  }
  if (
    branch.startsWith("-") ||
    branch.startsWith(".") ||
    branch.startsWith("/") ||
    branch.endsWith("/") ||
    branch.endsWith(".") ||
    branch.includes("//") ||
    branch.includes("..") ||
    branch.includes("@{")
  ) {
    return "is not a safe git branch name.";
  }
  if (
    branch
      .split("/")
      .some((part) => part.startsWith(".") || part.endsWith(".lock"))
  ) {
    return "must not contain a component starting with dot or ending in .lock.";
  }
  return null;
}

function ipv4Octets(hostname) {
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(hostname)) {
    return null;
  }
  const octets = hostname.split(".").map(Number);
  return octets.every((octet) => octet >= 0 && octet <= 255) ? octets : null;
}

function isPrivateIpv4([a, b, c]) {
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

function isPrivateIpv6(hostname) {
  if (hostname === "::" || hostname === "::1" || hostname.startsWith("::")) {
    return true;
  }
  if (hostname.startsWith("2001:db8:")) {
    return true;
  }
  const first = Number.parseInt(hostname.split(":")[0], 16);
  return (
    (first & 0xfe00) === 0xfc00 ||
    (first & 0xffc0) === 0xfe80 ||
    (first & 0xff00) === 0xff00
  );
}

export function normalizeSmokeUrl(value) {
  if (typeof value !== "string" || value === "" || value !== value.trim()) {
    throw new TypeError("Smoke URL must be a non-empty string.");
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new TypeError("Smoke URL must be a valid URL.");
  }
  if (url.protocol !== "https:") {
    throw new TypeError("Smoke URL must use https.");
  }
  if (url.username !== "" || url.password !== "") {
    throw new TypeError("Smoke URL must not contain credentials.");
  }
  if (url.search !== "" || url.hash !== "") {
    throw new TypeError("Smoke URL must not contain a query or fragment.");
  }
  if (!url.pathname.endsWith("/")) {
    throw new TypeError("Smoke URL path must end with /.");
  }

  const hostname = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const privateSuffixes = [
    ".localhost",
    ".local",
    ".internal",
    ".lan",
    ".home",
    ".corp",
    ".intranet"
  ];
  if (
    hostname === "localhost" ||
    privateSuffixes.some((suffix) => hostname.endsWith(suffix))
  ) {
    throw new TypeError("Smoke URL must use a public hostname.");
  }

  const octets = ipv4Octets(hostname);
  if (octets !== null) {
    if (isPrivateIpv4(octets)) {
      throw new TypeError("Smoke URL must not use a private IP address.");
    }
    return url.href;
  }
  if (hostname.includes(":")) {
    if (isPrivateIpv6(hostname)) {
      throw new TypeError("Smoke URL must not use a private IP address.");
    }
    return url.href;
  }

  const labels = hostname.split(".");
  if (labels.length < 2) {
    throw new TypeError("Smoke URL must use a public hostname.");
  }
  if (
    labels.some(
      (label) =>
        label.length < 1 ||
        label.length > 63 ||
        !/^[a-z0-9-]+$/.test(label) ||
        label.startsWith("-") ||
        label.endsWith("-")
    ) ||
    !/^(?:[a-z]{2,}|xn--[a-z0-9-]+)$/.test(labels.at(-1))
  ) {
    throw new TypeError("Smoke URL must use a valid public hostname.");
  }
  return url.href;
}

export function deployWorkflowError(value) {
  if (
    typeof value !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]*\.ya?ml$/.test(value) ||
    value.includes("..")
  ) {
    return "must be a workflow filename ending in .yml or .yaml.";
  }
  return null;
}

export function validateDeploymentConfig(value, policy = POLICY) {
  const issues = [];
  if (!isPlainObject(value)) {
    throw new ConfigError(["Config must be a JSON object."]);
  }
  for (const field of Object.keys(value)) {
    if (field !== "version" && field !== "targets") {
      issues.push(`${field} is not allowed.`);
    }
  }
  if (value.version !== policy.configVersion) {
    issues.push(`version must be ${policy.configVersion}.`);
  }
  if (!isPlainObject(value.targets)) {
    issues.push("targets must be an object keyed by role.");
    throw new ConfigError(issues);
  }
  for (const role of Object.keys(value.targets)) {
    if (!Object.hasOwn(policy.roles, role)) {
      issues.push(`targets.${role} is not a known role.`);
    }
  }
  if (!Object.hasOwn(value.targets, "main")) {
    issues.push("targets.main is required.");
  }

  const targets = {};
  const branchOwners = new Map();
  const urlOwners = new Map();

  for (const [role, rolePolicy] of Object.entries(policy.roles)) {
    if (!Object.hasOwn(value.targets, role)) {
      continue;
    }
    const raw = value.targets[role];
    if (!isPlainObject(raw)) {
      issues.push(`targets.${role} must be an object.`);
      continue;
    }

    const allowedFields = rolePolicy.deployment
      ? new Set(["branch", "urls", "deployWorkflow"])
      : new Set(["branch"]);
    for (const field of Object.keys(raw)) {
      if (!allowedFields.has(field)) {
        issues.push(`targets.${role}.${field} is not allowed.`);
      }
    }

    const target = {};
    const branchError = branchNameError(raw.branch, policy);
    if (branchError !== null) {
      issues.push(`targets.${role}.branch ${branchError}`);
    } else if (branchOwners.has(raw.branch)) {
      issues.push(
        `targets.${role}.branch duplicates targets.${branchOwners.get(raw.branch)}.branch.`
      );
    } else {
      branchOwners.set(raw.branch, role);
      target.branch = raw.branch;
    }

    if (rolePolicy.deployment) {
      if (!Array.isArray(raw.urls) || raw.urls.length === 0) {
        issues.push(`targets.${role}.urls must be a non-empty array.`);
      } else {
        const urls = [];
        raw.urls.forEach((url, index) => {
          try {
            const normalized = normalizeSmokeUrl(url);
            if (urlOwners.has(normalized)) {
              issues.push(
                `targets.${role}.urls[${index}] duplicates a URL already used by ${urlOwners.get(normalized)}.`
              );
            } else {
              urlOwners.set(normalized, role);
              urls.push(normalized);
            }
          } catch (error) {
            issues.push(`targets.${role}.urls[${index}]: ${error.message}`);
          }
        });
        target.urls = urls;
      }

      if (Object.hasOwn(raw, "deployWorkflow")) {
        const workflowError = deployWorkflowError(raw.deployWorkflow);
        if (workflowError !== null) {
          issues.push(`targets.${role}.deployWorkflow ${workflowError}`);
        } else {
          target.deployWorkflow = raw.deployWorkflow;
        }
      }
    }

    targets[role] = target;
  }

  if (issues.length > 0) {
    throw new ConfigError(issues);
  }
  return freezeDeep({ version: policy.configVersion, targets });
}

export function parseDeploymentConfig(text, policy = POLICY) {
  if (typeof text !== "string") {
    throw new ConfigError(["Config text must be a string."]);
  }
  let value;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new ConfigError([`Invalid JSON: ${error.message}`]);
  }
  return validateDeploymentConfig(value, policy);
}

export function formatDeploymentConfig(value, policy = POLICY) {
  const config = validateDeploymentConfig(value, policy);
  const targets = {};
  for (const role of Object.keys(policy.roles)) {
    if (!Object.hasOwn(config.targets, role)) {
      continue;
    }
    const target = config.targets[role];
    targets[role] = { branch: target.branch };
    if (target.urls !== undefined) {
      targets[role].urls = [...target.urls];
    }
    if (target.deployWorkflow !== undefined) {
      targets[role].deployWorkflow = target.deployWorkflow;
    }
  }
  return `${JSON.stringify({ version: config.version, targets }, null, 2)}\n`;
}
