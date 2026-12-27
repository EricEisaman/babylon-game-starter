// Local pre-deploy gate for GitHub Actions workflows and deployment config.
// Fails on deprecated action majors, Node version drift between the
// Codespace, CI, and host templates, settings declaration drift, tracked
// build output, and missing release gates. No dependencies.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const EXPECTED_NODE_MAJOR = 24;
const MIN_ACTION_MAJOR = {
  "actions/checkout": 7,
  "actions/setup-node": 7,
  "actions/upload-pages-artifact": 5,
  "actions/deploy-pages": 5
};
const WORKFLOW_DIR = ".github/workflows";
const PREPARE_SCRIPT = "src/deployment/scripts/prepare-deployment.mjs";
const SETTINGS_DIR = "src/deployment/settings";
const ALLOWED_HOSTS = ["github.io", "netlify", "render.com"];

const errors = [];
const fail = (file, message) => errors.push(`${file}: ${message}`);

const localNodeMajor = Number(process.versions.node.split(".")[0]);
if (localNodeMajor !== EXPECTED_NODE_MAJOR) {
  fail("codespace", `Node ${process.versions.node} does not match CI Node ${EXPECTED_NODE_MAJOR}`);
}

function checkActionPins(file, text) {
  const pins = [...text.matchAll(/uses:\s*([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)@v(\d+)/g)];
  for (const [, action, majorText] of pins) {
    const major = Number(majorText);
    if (!(action in MIN_ACTION_MAJOR)) {
      fail(file, `unknown action ${action}; review it and add a minimum major`);
    } else if (major < MIN_ACTION_MAJOR[action]) {
      fail(file, `${action}@v${major} is below minimum v${MIN_ACTION_MAJOR[action]}`);
    }
  }
  return pins;
}

function checkNodeVersions(file, text) {
  const versions = [
    ...text.matchAll(/node-version:\s*"?(\d+)/g),
    ...text.matchAll(/NODE_VERSION\s*=\s*"?(\d+)/g),
    ...text.matchAll(/- key: NODE_VERSION(?:\\n|\n)\s*value:\s*"?(\d+)/g)
  ].map((match) => Number(match[1]));
  const isReleaseTestWorkflow = file === "release-orchestration-tests.yml";
  if (isReleaseTestWorkflow) {
    versions.push(
      ...[...text.matchAll(/-\s*"(20\.19\.0|24)"/g)].map((match) =>
        Number(match[1].split(".")[0])
      )
    );
  }
  const allowedMajors = isReleaseTestWorkflow
    ? [20, EXPECTED_NODE_MAJOR]
    : [EXPECTED_NODE_MAJOR];
  for (const version of versions) {
    if (!allowedMajors.includes(version)) {
      fail(
        file,
        `Node version ${version} does not match ${allowedMajors.join(" or ")}`
      );
    }
  }
  return versions;
}

const files = readdirSync(WORKFLOW_DIR)
  .filter((name) => name.endsWith(".yml") || name.endsWith(".yaml"))
  .sort();
if (files.length === 0) fail(WORKFLOW_DIR, "no workflow files found");
const contents = new Map(files.map((name) => [name, readFileSync(join(WORKFLOW_DIR, name), "utf8")]));

for (const [name, text] of contents) {
  if (text.includes("\t")) fail(name, "tab character in workflow YAML");
  for (const [label, pattern] of [
    ["name", /^name:/m],
    ["on", /^on:/m],
    ["jobs", /^jobs:/m],
    ["runs-on", /runs-on:/]
  ]) {
    if (!pattern.test(text)) fail(name, `missing ${label}`);
  }
  const usesLines = text.match(/^\s*-?\s*uses:/gm) ?? [];
  const pins = checkActionPins(name, text);
  if (usesLines.length !== pins.length) fail(name, "every uses line must pin an action major version");
  const nodeVersions = checkNodeVersions(name, text);
  if (text.includes("actions/setup-node") && nodeVersions.length === 0) {
    fail(name, "setup-node without node-version");
  }
}

if (!existsSync(PREPARE_SCRIPT)) {
  fail(PREPARE_SCRIPT, "missing deployment generator");
} else {
  const prepareText = readFileSync(PREPARE_SCRIPT, "utf8");
  checkActionPins(PREPARE_SCRIPT, prepareText);
  if (checkNodeVersions(PREPARE_SCRIPT, prepareText).length === 0) {
    fail(PREPARE_SCRIPT, "no Node version pins found in host templates");
  }
  for (const needle of [
    "assert_deploy_branch",
    "needs: assert_deploy_branch",
    'refs/heads/${deployBranch}',
    "--declarations-only",
    "writeSettingsDeclarations"
  ]) {
    if (!prepareText.includes(needle)) fail(PREPARE_SCRIPT, `missing required text: ${needle}`);
  }
}

for (const file of ["netlify.toml", "render.yaml"]) {
  if (!existsSync(file)) {
    fail(file, "missing canonical host artifact");
  } else {
    checkNodeVersions(file, readFileSync(file, "utf8"));
  }
}

if (!existsSync(".gitignore")) {
  fail(".gitignore", "missing ignore file");
} else {
  const ignoreLines = readFileSync(".gitignore", "utf8")
    .split("\n")
    .map((line) => line.trim());
  if (!ignoreLines.includes("dist") && !ignoreLines.includes("dist/")) {
    fail(".gitignore", "missing dist ignore rule");
  }
}

try {
  const scripts = JSON.parse(readFileSync("package.json", "utf8")).scripts ?? {};
  if (scripts["check:workflows"] !== "node scripts/check-workflows.mjs") {
    fail("package.json", "check:workflows must run node scripts/check-workflows.mjs");
  }
  if (!(scripts.predeploy ?? "").includes("npm run check:workflows")) {
    fail("package.json", "predeploy must include npm run check:workflows");
  }
  if (!(scripts["deploy:prepare"] ?? "").includes(PREPARE_SCRIPT)) {
    fail("package.json", `deploy:prepare must run ${PREPARE_SCRIPT}`);
  }
} catch (error) {
  fail("package.json", `could not read scripts: ${error.message}`);
}

let settingsHost = null;
const settingsSource = readFileSync(join(SETTINGS_DIR, "settings.mjs"), "utf8");
const hostMatch = settingsSource.match(/^\s*host:\s*'([^']+)'/m);
if (!hostMatch) {
  fail(join(SETTINGS_DIR, "settings.mjs"), "missing host setting");
} else {
  settingsHost = hostMatch[1];
  if (!ALLOWED_HOSTS.includes(settingsHost)) {
    fail(join(SETTINGS_DIR, "settings.mjs"), `unsupported host ${settingsHost}`);
  }
  const jsdocMatch = settingsSource.match(/DeploymentSettings<'([^']+)'>/);
  if (!jsdocMatch || jsdocMatch[1] !== settingsHost) {
    fail(
      join(SETTINGS_DIR, "settings.mjs"),
      `JSDoc DeploymentSettings host does not match host ${settingsHost}; run npm run deploy:prepare`
    );
  }
  for (const declarationFile of ["settings.mjs.d.ts", "settings.d.mts"]) {
    const declarationPath = join(SETTINGS_DIR, declarationFile);
    const declarationMatch = readFileSync(declarationPath, "utf8").match(/DeploymentSettings<'([^']+)'>/);
    if (!declarationMatch || declarationMatch[1] !== settingsHost) {
      fail(
        declarationPath,
        `declaration host does not match settings host ${settingsHost}; run npm run deploy:prepare`
      );
    }
  }
}

try {
  const trackedDist = execFileSync("git", ["ls-files", "--", "dist"], { encoding: "utf8" }).trim();
  if (trackedDist) {
    fail("dist", `build output must not be tracked: ${trackedDist.split("\n").join(", ")}`);
  }
} catch (error) {
  fail("dist", `could not list tracked files with git: ${error.message}`);
}

function requireText(file, needles) {
  const text = contents.get(file);
  if (!text) {
    fail(file, "missing workflow");
    return;
  }
  for (const needle of needles) {
    if (!text.includes(needle)) fail(file, `missing required text: ${needle}`);
  }
}

requireText("typecheck.yml", [
  "sync/**",
  "main",
  "feature/**",
  "npm run format:check",
  "npm run lint",
  "npm run typecheck"
]);
requireText("release-orchestration-tests.yml", [
  "ubuntu-latest",
  "windows-latest",
  "macos-latest",
  '"20.19.0"',
  '"24"',
  "node-version: ${{ matrix.node-version }}",
  "permissions:",
  "contents: read",
  "npm run test:release:coverage"
]);
requireText("sync-feature-tag-to-deploy-branches.yml", [
  "tags:",
  "feature/**",
  ".github/deployment-targets.json",
  "scripts/release-feature/sync-workflow.mjs",
  "matrix --config",
  "validate-existing",
  "resolve_canonical_conflicts",
  "merge_source_ref",
  "is-canonical --path",
  "canonical-files",
  "git checkout --theirs",
  "Auto-resolved canonical conflict",
  "src/deployment/settings/settings.mjs merge=ours",
  "--declarations-only",
  "git rm -r --cached",
  "gh pr reopen",
  "npm run check:workflows",
  "npm run export:playground",
  "npm run typecheck",
  "npm run lint",
  "npm run format:check"
]);
requireText("deploy-github-pages.yml", [
  "assert_deploy_branch",
  "needs: assert_deploy_branch",
  "refs/heads/gh-deploy",
  "if: ${{ github.ref == 'refs/heads/gh-deploy' }}",
  "actions/upload-pages-artifact",
  "actions/deploy-pages"
]);

const typecheckWorkflow = contents.get("typecheck.yml") ?? "";
if (typecheckWorkflow.includes("pull_request:")) {
  fail("typecheck.yml", "pull_request trigger reintroduces queued and approval-blocked sync PR runs");
}

const releaseTestWorkflow =
  contents.get("release-orchestration-tests.yml") ?? "";
if (releaseTestWorkflow.includes("pull_request:")) {
  fail(
    "release-orchestration-tests.yml",
    "pull_request trigger reintroduces queued and approval-blocked sync PR runs"
  );
}

const syncWorkflow = contents.get("sync-feature-tag-to-deploy-branches.yml") ?? "";
for (const needle of [
  "settings.mjs.d.ts merge=ours",
  "settings.d.mts merge=ours",
  "resolve_canonical_workflow_conflicts",
  "--force-with-lease",
  "target_branch: main",
  "render-deploy",
  "netlify-deployment",
  "gh-deploy",
  "sync/${TARGET_BRANCH}"
]) {
  if (syncWorkflow.includes(needle)) {
    fail(
      "sync-feature-tag-to-deploy-branches.yml",
      `forbidden sync workflow text must not return: ${needle}`
    );
  }
}

const deploymentConfigPath = ".github/deployment-targets.json";
if (existsSync(deploymentConfigPath)) {
  try {
    const deploymentConfig = JSON.parse(readFileSync(deploymentConfigPath, "utf8"));
    const mainBranch = deploymentConfig.targets?.main?.branch;
    if (typeof mainBranch === "string" && !typecheckWorkflow.includes(mainBranch)) {
      fail(
        "typecheck.yml",
        `push branches must include configured main branch ${mainBranch}`
      );
    }
    const pagesBranch = deploymentConfig.targets?.gh?.branch;
    if (typeof pagesBranch === "string") {
      const pagesWorkflow = contents.get("deploy-github-pages.yml") ?? "";
      if (!pagesWorkflow.includes(`branches: ["${pagesBranch}"]`)) {
        fail(
          "deploy-github-pages.yml",
          `push branches must include configured gh branch ${pagesBranch}`
        );
      }
      if (!pagesWorkflow.includes(`refs/heads/${pagesBranch}`)) {
        fail(
          "deploy-github-pages.yml",
          `deploy ref guard must use configured gh branch ${pagesBranch}`
        );
      }
    }
  } catch (error) {
    fail(deploymentConfigPath, `could not parse deployment config: ${error.message}`);
  }
}

if (errors.length > 0) {
  for (const error of errors) console.error(`workflow gate: ${error}`);
  process.exit(1);
}
console.log(
  `workflow gate ok: ${files.length} workflows, Node ${EXPECTED_NODE_MAJOR}, settings host ${settingsHost}, action majors current`
);
