import assert from "node:assert/strict";
import test from "node:test";

import {
  ALLOWED_SETTINGS_HOSTS,
  CANONICAL_FILES,
  DECLARATION_FILES,
  readSettingsIdentity,
  SETTINGS_FILE,
  settingsDeclarationText,
  targetIdentity,
  withSettingsIdentity
} from "./deployment-identity.mjs";
import { ReleaseFailure } from "./output.mjs";

const repository = { owner: "someone", repo: "my-fork" };

test("deployment identity constants are canonical and frozen", () => {
  assert.equal(SETTINGS_FILE, "src/deployment/settings/settings.mjs");
  assert.deepEqual(DECLARATION_FILES, [
    "src/deployment/settings/settings.mjs.d.ts",
    "src/deployment/settings/settings.d.mts"
  ]);
  assert.deepEqual(CANONICAL_FILES, [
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
  assert.deepEqual(ALLOWED_SETTINGS_HOSTS, [
    "github.io",
    "netlify",
    "render.com"
  ]);
  assert.equal(Object.isFrozen(DECLARATION_FILES), true);
  assert.equal(Object.isFrozen(CANONICAL_FILES), true);
  assert.equal(Object.isFrozen(ALLOWED_SETTINGS_HOSTS), true);
});

test("targetIdentity uses roles and caller supplied branch names", () => {
  const cases = [
    {
      options: { role: "main", branch: "trunk", repository },
      expected: {
        role: "main",
        branch: "trunk",
        provider: null,
        host: "render.com",
        type: "web-service",
        basePath: "/",
        preserveSettings: false
      }
    },
    {
      options: { role: "gh", branch: "pages", repository },
      expected: {
        role: "gh",
        branch: "pages",
        provider: "github-pages",
        host: "github.io",
        type: "static",
        basePath: "/my-fork/",
        preserveSettings: true
      }
    },
    {
      options: { role: "netlify", branch: "netlify-live", repository },
      expected: {
        role: "netlify",
        branch: "netlify-live",
        provider: "netlify",
        host: "netlify",
        type: "static",
        basePath: "/",
        preserveSettings: true
      }
    },
    {
      options: { role: "render", branch: "render-live", repository },
      expected: {
        role: "render",
        branch: "render-live",
        provider: "render",
        host: "render.com",
        type: "web-service",
        basePath: "/",
        preserveSettings: true
      }
    }
  ];

  for (const { options, expected } of cases) {
    const identity = targetIdentity(options);
    assert.deepEqual(identity, expected);
    assert.equal(Object.isFrozen(identity), true);
  }
});

test("targetIdentity derives Pages basePath for renamed and user sites", () => {
  assert.equal(
    targetIdentity({ role: "gh", branch: "pages", repository }).basePath,
    "/my-fork/"
  );
  assert.equal(
    targetIdentity({
      role: "gh",
      branch: "pages",
      repository: { owner: "Someone", repo: "someone.github.io" }
    }).basePath,
    "/"
  );
});

test("targetIdentity rejects unknown roles, branches, and repositories", () => {
  assert.throws(
    () => targetIdentity({ role: "staging", branch: "staging", repository }),
    (error) =>
      error instanceof ReleaseFailure &&
      error.stage === "preflight" &&
      error.code === "DEPLOYMENT_ROLE_UNKNOWN" &&
      /Unknown deployment role/.test(error.message)
  );
  assert.throws(
    () => targetIdentity({ role: "gh", branch: "sync/gh/test", repository }),
    /targets\.gh\.branch/
  );
  assert.throws(
    () => targetIdentity({ role: "gh", branch: "pages" }),
    /Repository owner and name are required/
  );
});

const mainSettingsCrlf = [
  "/** @type {import('../types/settings').DeploymentSettings<'render.com'>} */",
  "const deploymentSettings = {",
  "  host: 'render.com',",
  "  type: 'web-service',",
  "  services: [{ name: 'api', type: 'node' }],",
  "  static: { basePath: '/' }",
  "};",
  "export default deploymentSettings;",
  ""
].join("\r\n");

test("settings identity transforms preserve CRLF and services", () => {
  assert.deepEqual(readSettingsIdentity(mainSettingsCrlf), {
    jsdocHost: "render.com",
    host: "render.com",
    type: "web-service",
    basePath: "/"
  });

  const identity = targetIdentity({
    role: "gh",
    branch: "pages",
    repository: { owner: "EricEisaman", repo: "babylon-game-starter" }
  });
  const updated = withSettingsIdentity(mainSettingsCrlf, identity);

  assert.deepEqual(readSettingsIdentity(updated), {
    jsdocHost: "github.io",
    host: "github.io",
    type: "static",
    basePath: "/babylon-game-starter/"
  });
  assert.match(updated, /type: 'node'/);
  assert.match(updated, /\r\n/);
  assert.doesNotMatch(updated, /render\.com/);
});

test("settings identity transform preserves quote style", () => {
  const source = mainSettingsCrlf.replaceAll("'", '"');
  const updated = withSettingsIdentity(source, {
    host: "netlify",
    type: "static",
    basePath: "/"
  });
  assert.match(updated, /DeploymentSettings<"netlify">/);
  assert.match(updated, /host: "netlify"/);
  assert.match(updated, /type: "static"/);
});

test("readSettingsIdentity rejects ambiguous or inconsistent fields", () => {
  assert.throws(
    () => readSettingsIdentity(mainSettingsCrlf.replace("render.com", "netlify")),
    /does not match/
  );
  assert.throws(
    () =>
      readSettingsIdentity(
        mainSettingsCrlf.replace(
          "  host: 'render.com',",
          "  host: 'render.com',\r\n  host: 'render.com',"
        )
      ),
    /exactly one host/
  );
  assert.throws(
    () =>
      readSettingsIdentity(
        mainSettingsCrlf.replace("  type: 'web-service',\r\n", "")
      ),
    /exactly one type/
  );
});

test("withSettingsIdentity rejects invalid identity combinations", () => {
  assert.throws(
    () =>
      withSettingsIdentity(mainSettingsCrlf, {
        host: "example.com",
        type: "static",
        basePath: "/"
      }),
    /Unsupported settings host/
  );
  assert.throws(
    () =>
      withSettingsIdentity(mainSettingsCrlf, {
        host: "github.io",
        type: "web-service",
        basePath: "/"
      }),
    /requires type static/
  );
  assert.throws(
    () =>
      withSettingsIdentity(mainSettingsCrlf, {
        host: "netlify",
        type: "static",
        basePath: "relative/"
      }),
    /Invalid settings basePath/
  );
});

test("settingsDeclarationText matches deployment generator", () => {
  assert.equal(
    settingsDeclarationText("github.io"),
    "declare const deploymentSettings: " +
      "import('../types/settings').DeploymentSettings<'github.io'>;\n" +
      "\n" +
      "export default deploymentSettings;\n"
  );
  assert.throws(
    () => settingsDeclarationText("example.com"),
    /Unsupported settings host/
  );
});
