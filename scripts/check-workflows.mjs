// Local pre-deploy gate for GitHub Actions workflows.
// Fails on deprecated action majors, Node version drift between the
// Codespace and CI, and missing release gates. No dependencies.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const EXPECTED_NODE_MAJOR = 24;
const MIN_ACTION_MAJOR = {
  "actions/checkout": 7,
  "actions/setup-node": 7,
  "actions/upload-pages-artifact": 5,
  "actions/deploy-pages": 5
};
const WORKFLOW_DIR = ".github/workflows";

const errors = [];
const fail = (file, message) => errors.push(`${file}: ${message}`);

const localNodeMajor = Number(process.versions.node.split(".")[0]);
if (localNodeMajor !== EXPECTED_NODE_MAJOR) {
  fail("codespace", `Node ${process.versions.node} does not match CI Node ${EXPECTED_NODE_MAJOR}`);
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
  const pins = [...text.matchAll(/uses:\s*([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)@v(\d+)/g)];
  if (usesLines.length !== pins.length) fail(name, "every uses line must pin an action major version");
  for (const [, action, majorText] of pins) {
    const major = Number(majorText);
    if (!(action in MIN_ACTION_MAJOR)) {
      fail(name, `unknown action ${action}; review it and add a minimum major`);
    } else if (major < MIN_ACTION_MAJOR[action]) {
      fail(name, `${action}@v${major} is below minimum v${MIN_ACTION_MAJOR[action]}`);
    }
  }
  const nodeVersions = [...text.matchAll(/node-version:\s*"?(\d+)/g)].map((m) => Number(m[1]));
  if (text.includes("actions/setup-node") && nodeVersions.length === 0) {
    fail(name, "setup-node without node-version");
  }
  for (const version of nodeVersions) {
    if (version !== EXPECTED_NODE_MAJOR) fail(name, `node-version ${version} does not match ${EXPECTED_NODE_MAJOR}`);
  }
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
requireText("sync-feature-tag-to-deploy-branches.yml", [
  "tags:",
  "feature/**",
  "resolve_canonical_workflow_conflicts",
  "merge_source_ref",
  ".github/workflows/*.yml",
  "git checkout --theirs",
  "Auto-resolved canonical workflow conflict",
  "npm run export:playground",
  "npm run typecheck",
  "npm run lint",
  "npm run format:check"
]);
requireText("deploy-github-pages.yml", [
  "assert_deploy_branch",
  "refs/heads/gh-deploy",
  "actions/upload-pages-artifact",
  "actions/deploy-pages"
]);

const typecheckWorkflow = contents.get("typecheck.yml") ?? "";
if (typecheckWorkflow.includes("pull_request:")) {
  fail("typecheck.yml", "pull_request trigger reintroduces queued and approval-blocked sync PR runs");
}

if (errors.length > 0) {
  for (const error of errors) console.error(`workflow gate: ${error}`);
  process.exit(1);
}
console.log(`workflow gate ok: ${files.length} workflows, Node ${EXPECTED_NODE_MAJOR}, action majors current`);
