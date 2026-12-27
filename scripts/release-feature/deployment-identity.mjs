import { branchNameError } from "./config.mjs";
import { ReleaseFailure } from "./output.mjs";
import { POLICY } from "./policy.mjs";
import { pagesBasePath, RepositoryError } from "./repository.mjs";

export const SETTINGS_FILE = "src/deployment/settings/settings.mjs";

export const DECLARATION_FILES = Object.freeze([
  "src/deployment/settings/settings.mjs.d.ts",
  "src/deployment/settings/settings.d.mts"
]);

export const CANONICAL_FILES = Object.freeze([
  "package.json",
  "package-lock.json",
  ".gitignore",
  ".github/deployment-targets.json",
  "netlify.toml",
  "render.yaml",
  "Dockerfile",
  "nginx.conf",
  "docker-entrypoint.sh",
  "vite.config.ts",
  "deploy/chat-proxy.env.defaults",
  "src/deployment/templates/nginx.chat-proxy.conf.template",
  "scripts/check-workflows.mjs",
  "src/deployment/scripts/prepare-deployment.mjs"
]);

export const ALLOWED_SETTINGS_HOSTS = Object.freeze([
  "github.io",
  "netlify",
  "render.com"
]);

const TYPE_BY_HOST = Object.freeze({
  "github.io": "static",
  netlify: "static",
  "render.com": "web-service"
});

const IDENTITY_BY_PROVIDER = Object.freeze({
  "github-pages": Object.freeze({ host: "github.io", type: "static" }),
  netlify: Object.freeze({ host: "netlify", type: "static" }),
  render: Object.freeze({ host: "render.com", type: "web-service" })
});

const MAIN_SETTINGS_IDENTITY = IDENTITY_BY_PROVIDER.render;
const BASE_PATH_PATTERN = /^\/(?:[A-Za-z0-9._-]+\/)*$/;

function identityFailure(message, options = {}) {
  return new ReleaseFailure({
    stage: "preflight",
    code: options.code ?? "DEPLOYMENT_IDENTITY_INVALID",
    message,
    instructions: options.instructions ?? [
      "Restore the canonical deployment settings identity fields, then " +
        "rerun the same release command."
    ],
    evidence: options.evidence ?? {},
    cause: options.cause
  });
}

export function targetIdentity(options, policy = POLICY) {
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    throw identityFailure("Deployment target identity options are required.", {
      code: "DEPLOYMENT_TARGET_INVALID",
      instructions: [
        "Fix the deployment target configuration, then rerun the same " +
          "release command."
      ]
    });
  }

  const { role, branch, repository } = options;
  if (typeof role !== "string" || !Object.hasOwn(policy.roles, role)) {
    throw identityFailure(`Unknown deployment role: ${String(role)}.`, {
      code: "DEPLOYMENT_ROLE_UNKNOWN",
      instructions: [
        "Use a role defined in the deployment policy, then rerun the same " +
          "release command."
      ],
      evidence: typeof role === "string" ? { role } : {}
    });
  }

  const branchError = branchNameError(branch, policy);
  if (branchError !== null) {
    throw identityFailure(`targets.${role}.branch ${branchError}`, {
      code: "DEPLOYMENT_TARGET_INVALID",
      instructions: [
        "Fix the deployment target branch in " +
          ".github/deployment-targets.json or the caller arguments, then " +
          "rerun the same release command."
      ],
      evidence: { role, branch: String(branch) }
    });
  }

  const rolePolicy = policy.roles[role];
  const provider = rolePolicy.provider ?? null;
  const settings = provider === null
    ? MAIN_SETTINGS_IDENTITY
    : IDENTITY_BY_PROVIDER[provider];
  if (!settings) {
    throw identityFailure(
      `Unsupported deployment provider for role ${role}: ${String(provider)}.`,
      {
        code: "DEPLOYMENT_PROVIDER_UNKNOWN",
        instructions: [
          "Fix the deployment role provider in the release policy, then " +
            "rerun the same release command."
        ],
        evidence: { role, provider: String(provider) }
      }
    );
  }

  let basePath = "/";
  if (provider === "github-pages") {
    try {
      basePath = pagesBasePath(repository?.owner, repository?.repo);
    } catch (error) {
      if (!(error instanceof RepositoryError)) {
        throw error;
      }
      throw identityFailure(
        `Repository owner and name are required for the ${role} target ` +
          "basePath.",
        {
          code: "REPOSITORY_IDENTITY_REQUIRED",
          instructions: [
            "Run inside a clone whose selected remote identifies the " +
              "GitHub repository, then rerun the same release command."
          ],
          evidence: { role, branch },
          cause: error
        }
      );
    }
  }

  return Object.freeze({
    role,
    branch,
    provider,
    host: settings.host,
    type: settings.type,
    basePath,
    preserveSettings: rolePolicy.deployment === true
  });
}

function validateSettingsIdentity(identity, options = {}) {
  if (!identity || typeof identity !== "object" || Array.isArray(identity)) {
    throw identityFailure("Settings identity is required.", {
      code: "SETTINGS_IDENTITY_INVALID"
    });
  }

  const { jsdocHost, host, type, basePath } = identity;
  if (!ALLOWED_SETTINGS_HOSTS.includes(host)) {
    throw identityFailure(`Unsupported settings host: ${String(host)}.`, {
      code: "SETTINGS_IDENTITY_INVALID",
      evidence: { host: String(host) }
    });
  }
  if (options.requireJSDocHost === true) {
    if (!ALLOWED_SETTINGS_HOSTS.includes(jsdocHost)) {
      throw identityFailure(
        `Unsupported settings JSDoc host: ${String(jsdocHost)}.`,
        {
          code: "SETTINGS_IDENTITY_INVALID",
          evidence: { jsdocHost: String(jsdocHost), host }
        }
      );
    }
    if (jsdocHost !== host) {
      throw identityFailure(
        `settings.mjs JSDoc host ${jsdocHost} does not match host ${host}.`,
        {
          code: "SETTINGS_IDENTITY_INVALID",
          evidence: { jsdocHost, host }
        }
      );
    }
  }
  if (TYPE_BY_HOST[host] !== type) {
    throw identityFailure(
      `settings.mjs host ${host} requires type ${TYPE_BY_HOST[host]}, ` +
        `not ${String(type)}.`,
      {
        code: "SETTINGS_IDENTITY_INVALID",
        evidence: { host, type: String(type) }
      }
    );
  }
  if (typeof basePath !== "string" || !BASE_PATH_PATTERN.test(basePath)) {
    throw identityFailure(
      `Invalid settings basePath: ${String(basePath)}.`,
      {
        code: "SETTINGS_IDENTITY_INVALID",
        evidence: { host, type, basePath: String(basePath) }
      }
    );
  }
}

function quotedMatches(source, pattern) {
  return [...source.matchAll(pattern)].filter(
    (match) => match[1].at(-1) === match[3][0]
  );
}

function requireSingle(matches, label) {
  if (matches.length !== 1) {
    throw identityFailure(
      `settings.mjs must contain exactly one ${label} identity field.`,
      {
        code: "SETTINGS_IDENTITY_INVALID",
        evidence: { field: label, count: matches.length }
      }
    );
  }
  return matches[0];
}

function valueSpan(match) {
  const start = match.index + match[1].length;
  return { start, end: start + match[2].length };
}

function locateSettingsIdentity(source) {
  if (typeof source !== "string" || source.trim() === "") {
    throw identityFailure("settings.mjs source is required.", {
      code: "SETTINGS_IDENTITY_INVALID"
    });
  }

  const jsdoc = requireSingle(
    quotedMatches(source, /(DeploymentSettings<['"])([^'"]+)(['"]>)/g),
    "JSDoc host"
  );
  const host = requireSingle(
    quotedMatches(source, /(\bhost\s*:\s*['"])([^'"]+)(['"])/g),
    "host"
  );
  const basePath = requireSingle(
    quotedMatches(source, /(\bbasePath\s*:\s*['"])([^'"]*)(['"])/g),
    "basePath"
  );
  const boundary = [...source.matchAll(/\b(?:services|static)\s*:/g)].find(
    (match) => match.index > host.index
  );
  const boundaryIndex = boundary?.index ?? source.length;
  const type = requireSingle(
    quotedMatches(source, /(\btype\s*:\s*['"])([^'"]+)(['"])/g).filter(
      (match) => match.index > host.index && match.index < boundaryIndex
    ),
    "type"
  );

  if (
    !(
      jsdoc.index < host.index &&
      host.index < type.index &&
      type.index < basePath.index
    )
  ) {
    throw identityFailure(
      "settings.mjs identity fields are not in canonical order.",
      { code: "SETTINGS_IDENTITY_INVALID" }
    );
  }

  const identity = {
    jsdocHost: jsdoc[2],
    host: host[2],
    type: type[2],
    basePath: basePath[2]
  };
  validateSettingsIdentity(identity, { requireJSDocHost: true });

  return {
    identity: Object.freeze(identity),
    spans: {
      jsdocHost: valueSpan(jsdoc),
      host: valueSpan(host),
      type: valueSpan(type),
      basePath: valueSpan(basePath)
    }
  };
}

export function readSettingsIdentity(source) {
  return locateSettingsIdentity(source).identity;
}

export function withSettingsIdentity(source, identity) {
  const located = locateSettingsIdentity(source);
  validateSettingsIdentity(identity);

  const replacements = [
    { span: located.spans.jsdocHost, value: identity.host },
    { span: located.spans.host, value: identity.host },
    { span: located.spans.type, value: identity.type },
    { span: located.spans.basePath, value: identity.basePath }
  ].sort((left, right) => right.span.start - left.span.start);

  let updated = source;
  for (const { span, value } of replacements) {
    updated = updated.slice(0, span.start) + value + updated.slice(span.end);
  }

  const actual = readSettingsIdentity(updated);
  const expected = {
    jsdocHost: identity.host,
    host: identity.host,
    type: identity.type,
    basePath: identity.basePath
  };
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw identityFailure(
      "settings.mjs identity transform did not apply.",
      { code: "SETTINGS_IDENTITY_INVALID", evidence: expected }
    );
  }
  return updated;
}

export function settingsDeclarationText(host) {
  if (!ALLOWED_SETTINGS_HOSTS.includes(host)) {
    throw identityFailure(`Unsupported settings host: ${String(host)}.`, {
      code: "SETTINGS_IDENTITY_INVALID",
      evidence: { host: String(host) }
    });
  }
  return "declare const deploymentSettings: " +
    `import('../types/settings').DeploymentSettings<'${host}'>;\n` +
    "\n" +
    "export default deploymentSettings;\n";
}
