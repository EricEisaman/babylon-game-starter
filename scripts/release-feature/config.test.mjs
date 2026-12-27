import assert from "node:assert/strict";
import test from "node:test";

import {
  ConfigError,
  branchNameError,
  formatDeploymentConfig,
  normalizeSmokeUrl,
  parseDeploymentConfig,
  validateDeploymentConfig
} from "./config.mjs";

function validConfig() {
  return {
    version: 1,
    targets: {
      render: {
        branch: "render-live",
        urls: ["https://example.onrender.com/"]
      },
      main: { branch: "main" },
      gh: {
        branch: "gh-pages-live",
        urls: [
          "https://example.github.io/project/",
          "https://docs.example.com/project/"
        ],
        deployWorkflow: "deploy-pages.yml"
      }
    }
  };
}

function assertConfigIssue(value, pattern) {
  assert.throws(
    () => validateDeploymentConfig(value),
    (error) =>
      error instanceof ConfigError &&
      error.issues.some((issue) => pattern.test(issue))
  );
}

test("valid config normalizes role and field order", () => {
  const config = validateDeploymentConfig(validConfig());
  assert.deepEqual(Object.keys(config.targets), ["main", "gh", "render"]);
  assert.equal(
    formatDeploymentConfig(validConfig()),
    `{
  "version": 1,
  "targets": {
    "main": {
      "branch": "main"
    },
    "gh": {
      "branch": "gh-pages-live",
      "urls": [
        "https://example.github.io/project/",
        "https://docs.example.com/project/"
      ],
      "deployWorkflow": "deploy-pages.yml"
    },
    "render": {
      "branch": "render-live",
      "urls": [
        "https://example.onrender.com/"
      ]
    }
  }
}
`
  );
});

test("omitted deployment roles are unconfigured", () => {
  const config = validateDeploymentConfig({
    version: 1,
    targets: { main: { branch: "trunk" } }
  });
  assert.deepEqual(Object.keys(config.targets), ["main"]);
});

test("config rejects unknown fields, roles, and versions", () => {
  const unknownField = validConfig();
  unknownField.extra = true;
  assertConfigIssue(unknownField, /extra is not allowed/);

  const unknownRole = validConfig();
  unknownRole.targets.preview = { branch: "preview" };
  assertConfigIssue(unknownRole, /preview is not a known role/);

  const wrongVersion = validConfig();
  wrongVersion.version = 2;
  assertConfigIssue(wrongVersion, /version must be 1/);

  const mainUrls = validConfig();
  mainUrls.targets.main.urls = ["https://example.com/"];
  assertConfigIssue(mainUrls, /targets\.main\.urls is not allowed/);
});

test("config requires main and deployment URLs", () => {
  const missingMain = validConfig();
  delete missingMain.targets.main;
  assertConfigIssue(missingMain, /targets\.main is required/);

  const missingUrls = validConfig();
  delete missingUrls.targets.gh.urls;
  assertConfigIssue(missingUrls, /targets\.gh\.urls must be a non-empty array/);
});

test("config rejects duplicate branches and URLs", () => {
  const duplicateBranch = validConfig();
  duplicateBranch.targets.render.branch = "main";
  assertConfigIssue(duplicateBranch, /duplicates targets\.main\.branch/);

  const duplicateUrl = validConfig();
  duplicateUrl.targets.render.urls = ["https://example.github.io/project/"];
  assertConfigIssue(duplicateUrl, /duplicates a URL already used by gh/);
});

test("branch validation rejects unsafe generated and git names", () => {
  assert.equal(branchNameError("release/main-2026"), null);
  for (const branch of [
    "",
    "-main",
    "refs/heads/main",
    "sync/gh/feature-foo-1",
    "feature..foo",
    "feature.lock",
    "feature//foo",
    "feature foo",
    "HEAD"
  ]) {
    assert.notEqual(branchNameError(branch), null, branch);
  }
});

test("smoke URL validation requires public HTTPS base URLs", () => {
  assert.equal(
    normalizeSmokeUrl("https://Example.GitHub.io/project/"),
    "https://example.github.io/project/"
  );
  for (const url of [
    "http://example.com/",
    "https://user:secret@example.com/",
    "https://localhost/",
    "https://printer.local/",
    "https://192.168.1.10/",
    "https://[::1]/",
    "https://example.com/app",
    "https://example.com/?preview=1",
    "https://example.com/#top"
  ]) {
    assert.throws(() => normalizeSmokeUrl(url), TypeError, url);
  }
});

test("deploy workflow must be a workflow filename", () => {
  const badWorkflow = validConfig();
  badWorkflow.targets.gh.deployWorkflow = "../deploy.yml";
  assertConfigIssue(badWorkflow, /deployWorkflow must be a workflow filename/);
});

test("parseDeploymentConfig reports invalid JSON as ConfigError", () => {
  assert.throws(
    () => parseDeploymentConfig("{"),
    (error) =>
      error instanceof ConfigError && /Invalid JSON/.test(error.issues[0])
  );
});
