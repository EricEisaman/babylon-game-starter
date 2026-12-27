function freezeDeep(value) {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value)) {
      freezeDeep(child);
    }
    Object.freeze(value);
  }
  return value;
}

export const POLICY = freezeDeep({
  node: {
    minimumVersion: "20.19.0",
    engines: ">=20.19.0 || >=22.12.0"
  },
  configPath: ".github/deployment-targets.json",
  configVersion: 1,
  markerFile: "version.json",
  jsonSchemaVersion: 1,
  lockRef: "refs/release-locks/orchestration",
  syncBranchPrefix: "sync",
  logDirectoryName: "release-feature/logs",
  logRetention: 20,
  maxRedirects: 5,
  roles: {
    main: { label: "Main", deployment: false, provider: null },
    gh: { label: "GitHub Pages", deployment: true, provider: "github-pages" },
    netlify: { label: "Netlify", deployment: true, provider: "netlify" },
    render: { label: "Render", deployment: true, provider: "render" }
  },
  waitsMs: {
    workflowDiscovery: 2 * 60 * 1000,
    syncWorkflow: 30 * 60 * 1000,
    prMerge: 60 * 60 * 1000,
    deployStatus: 30 * 60 * 1000,
    smoke: 20 * 60 * 1000
  },
  pollingMs: {
    initial: 5 * 1000,
    maximum: 30 * 1000,
    heartbeat: 30 * 1000
  },
  exitCodes: {
    preflight: 2,
    lock: 3,
    source: 4,
    workflow: 5,
    merge: 6,
    deploy: 7,
    unlock: 8,
    interrupt: 130
  }
});

export function parseNodeVersion(version) {
  if (typeof version !== "string") {
    throw new TypeError("Node version must be a string.");
  }
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(version.trim());
  if (!match) {
    throw new TypeError(`Invalid Node version: ${version}`);
  }
  return match.slice(1).map(Number);
}

function compareVersions(left, right) {
  for (let index = 0; index < 3; index += 1) {
    if (left[index] !== right[index]) {
      return left[index] - right[index];
    }
  }
  return 0;
}

export function supportsNodeVersion(version, policy = POLICY) {
  const actual = parseNodeVersion(version);
  const minimum = parseNodeVersion(policy.node.minimumVersion);
  return compareVersions(actual, minimum) >= 0;
}

export function slugifyTag(tag) {
  if (typeof tag !== "string" || tag.trim() === "") {
    throw new TypeError("Tag must be a non-empty string.");
  }
  const slug = tag
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (
    slug === "" ||
    slug.includes("..") ||
    slug.startsWith(".") ||
    slug.endsWith(".lock")
  ) {
    throw new TypeError(`Tag cannot produce a safe sync branch: ${tag}`);
  }
  return slug;
}

export function syncBranchName(role, tag, policy = POLICY) {
  if (!Object.hasOwn(policy.roles, role)) {
    throw new RangeError(`Unknown deployment role: ${role}`);
  }
  return `${policy.syncBranchPrefix}/${role}/${slugifyTag(tag)}`;
}

export function assertPolicy(policy = POLICY) {
  const fail = (message) => {
    throw new TypeError(`Invalid release policy: ${message}`);
  };

  if (policy === null || typeof policy !== "object") {
    fail("policy must be an object.");
  }
  parseNodeVersion(policy.node?.minimumVersion);
  if (typeof policy.node?.engines !== "string" || policy.node.engines === "") {
    fail("node.engines must be a non-empty string.");
  }
  if (!Object.hasOwn(policy.roles ?? {}, "main")) {
    fail("roles.main is required.");
  }
  if (policy.roles.main.deployment !== false) {
    fail("roles.main must not be a deployment role.");
  }
  for (const [role, rolePolicy] of Object.entries(policy.roles)) {
    if (typeof rolePolicy.label !== "string" || rolePolicy.label === "") {
      fail(`roles.${role}.label must be a non-empty string.`);
    }
    if (typeof rolePolicy.deployment !== "boolean") {
      fail(`roles.${role}.deployment must be a boolean.`);
    }
    if (
      rolePolicy.provider !== null &&
      (typeof rolePolicy.provider !== "string" || rolePolicy.provider === "")
    ) {
      fail(`roles.${role}.provider must be null or a non-empty string.`);
    }
  }
  for (const [name, value] of Object.entries(policy.waitsMs ?? {})) {
    if (!Number.isFinite(value) || value <= 0) {
      fail(`waitsMs.${name} must be positive.`);
    }
  }
  const polling = policy.pollingMs ?? {};
  if (!Number.isFinite(polling.initial) || polling.initial <= 0) {
    fail("pollingMs.initial must be positive.");
  }
  if (!Number.isFinite(polling.maximum) || polling.maximum < polling.initial) {
    fail("pollingMs.maximum must be at least pollingMs.initial.");
  }
  if (!Number.isFinite(polling.heartbeat) || polling.heartbeat <= 0) {
    fail("pollingMs.heartbeat must be positive.");
  }
  if (!Number.isInteger(policy.logRetention) || policy.logRetention <= 0) {
    fail("logRetention must be a positive integer.");
  }
  if (!Number.isInteger(policy.maxRedirects) || policy.maxRedirects < 0) {
    fail("maxRedirects must be a non-negative integer.");
  }
  const exitCodes = Object.values(policy.exitCodes ?? {});
  if (
    exitCodes.length === 0 ||
    exitCodes.some((code) => !Number.isInteger(code) || code < 1 || code > 255) ||
    new Set(exitCodes).size !== exitCodes.length
  ) {
    fail("exitCodes must be unique integers from 1 to 255.");
  }
  if (
    typeof policy.lockRef !== "string" ||
    !/^refs\/[A-Za-z0-9._/-]+$/.test(policy.lockRef) ||
    policy.lockRef.includes("..")
  ) {
    fail("lockRef must be a safe refs/ name.");
  }
  for (const field of ["configPath", "markerFile", "logDirectoryName"]) {
    const value = policy[field];
    if (
      typeof value !== "string" ||
      value === "" ||
      value.startsWith("/") ||
      value.includes("\\") ||
      value.split("/").includes("..")
    ) {
      fail(`${field} must be a safe relative path.`);
    }
  }
  return true;
}

assertPolicy(POLICY);
