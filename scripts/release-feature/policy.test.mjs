import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import {
  POLICY,
  assertPolicy,
  parseNodeVersion,
  slugifyTag,
  supportsNodeVersion,
  syncBranchName
} from "./policy.mjs";

test("policy owns frozen release defaults", () => {
  assert.equal(POLICY.configPath, ".github/deployment-targets.json");
  assert.equal(POLICY.configVersion, 1);
  assert.equal(POLICY.markerFile, "version.json");
  assert.equal(POLICY.lockRef, "refs/release-locks/orchestration");
  assert.deepEqual(
    Object.values(POLICY.roles).map((role) => role.label),
    ["Main", "GitHub Pages", "Netlify", "Render"]
  );
  assert.equal(POLICY.waitsMs.workflowDiscovery, 120000);
  assert.equal(POLICY.waitsMs.syncWorkflow, 1800000);
  assert.equal(POLICY.waitsMs.prMerge, 3600000);
  assert.equal(POLICY.waitsMs.deployStatus, 1800000);
  assert.equal(POLICY.waitsMs.smoke, 1200000);
  assert.equal(POLICY.logRetention, 20);
  assert.throws(() => {
    POLICY.node.minimumVersion = "99.0.0";
  }, TypeError);
});

test("policy Node engines match package.json", () => {
  const packageJson = JSON.parse(
    fs.readFileSync(new URL("../../package.json", import.meta.url), "utf8")
  );
  assert.equal(packageJson.engines.node, POLICY.node.engines);
});

test("supportsNodeVersion enforces the policy floor", () => {
  assert.deepEqual(parseNodeVersion("v24.22.2"), [24, 22, 2]);
  assert.equal(supportsNodeVersion("20.18.9"), false);
  assert.equal(supportsNodeVersion("20.19.0"), true);
  assert.equal(supportsNodeVersion("v24.22.2"), true);
  assert.throws(() => supportsNodeVersion("24"), TypeError);
});

test("syncBranchName is deterministic by role and tag", () => {
  assert.equal(
    syncBranchName("gh", "feature/release-orchestration-1"),
    "sync/gh/feature-release-orchestration-1"
  );
  assert.equal(slugifyTag("feature/foo bar-2"), "feature-foo-bar-2");
  assert.throws(() => syncBranchName("unknown", "feature/foo-1"), RangeError);
  assert.throws(() => slugifyTag(".."), TypeError);
});

test("assertPolicy rejects unsafe policy edits", () => {
  assert.equal(assertPolicy(), true);

  const badPolling = structuredClone(POLICY);
  badPolling.pollingMs.maximum = badPolling.pollingMs.initial - 1;
  assert.throws(() => assertPolicy(badPolling), /pollingMs\.maximum/);

  const duplicateExitCode = structuredClone(POLICY);
  duplicateExitCode.exitCodes.lock = duplicateExitCode.exitCodes.preflight;
  assert.throws(() => assertPolicy(duplicateExitCode), /exitCodes/);

  const unsafePath = structuredClone(POLICY);
  unsafePath.configPath = "../deployment-targets.json";
  assert.throws(() => assertPolicy(unsafePath), /configPath/);
});
