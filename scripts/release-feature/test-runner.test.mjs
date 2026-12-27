import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  buildTestCommand,
  coverageFailures,
  discoverTestFiles,
  parseCoverageSummary,
  parseTestRunnerArgs,
  runTestRunner,
  selectTestFiles
} from "./test-runner.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(HERE, "..", "..");

function captureStream() {
  return {
    text: "",
    write(chunk) {
      this.text += chunk.toString();
    }
  };
}

function fakeSpawn({ output = "", code = 0 } = {}, calls = []) {
  return (command, args, options) => {
    calls.push({ command, args, options });
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    queueMicrotask(() => {
      if (output) {
        child.stdout.emit("data", Buffer.from(output));
      }
      child.emit("close", code);
    });
    return child;
  };
}

test("test runner discovers and selects sorted test files", () => {
  const directory = mkdtempSync(join(tmpdir(), "release-tests-"));
  writeFileSync(join(directory, "b.test.mjs"), "");
  writeFileSync(join(directory, "a.test.mjs"), "");
  writeFileSync(join(directory, "module.mjs"), "");

  assert.deepEqual(discoverTestFiles(directory), ["a.test.mjs", "b.test.mjs"]);
  assert.deepEqual(selectTestFiles(["a.test.mjs", "b.test.mjs"], ["b"]), [
    "b.test.mjs"
  ]);
  assert.deepEqual(parseTestRunnerArgs(["--coverage", "sync"]), {
    coverage: true,
    help: false,
    filters: ["sync"],
    error: null
  });
  assert.equal(parseTestRunnerArgs(["--wat"]).error, "Unknown test runner option: --wat");
});

test("test runner builds an explicit no-shell Node command", () => {
  const command = buildTestCommand({
    coverage: true,
    files: ["policy.test.mjs"]
  });

  assert.equal(command.command, process.execPath);
  assert.deepEqual(command.args, [
    "--experimental-test-coverage",
    "--test",
    "scripts/release-feature/policy.test.mjs"
  ]);
});

test("coverage parser and gate enforce ratchet floors", () => {
  const summary = parseCoverageSummary(
    [
      "ℹ  weak.mjs | 50.00 | 40.00 | 80.00 | 1-2",
      "ℹ  strong.mjs | 100.00 | 90.00 | 100.00 | ",
      "ℹ all files | 79.25 | 69.26 | 92.42 | "
    ].join("\n")
  );

  assert.equal(summary.lines, 79.25);
  assert.equal(summary.files.length, 2);
  assert.deepEqual(coverageFailures(summary), []);
  assert.deepEqual(
    coverageFailures({ lines: 70, branches: 60, functions: 80, files: [] }),
    [
      "lines coverage 70.00% is below 78%",
      "branches coverage 60.00% is below 68%",
      "functions coverage 80.00% is below 90%"
    ]
  );
  assert.deepEqual(coverageFailures(null), ["coverage summary was not found"]);
});

test("runTestRunner returns usage and no-match errors without spawning", async () => {
  const stdout = captureStream();
  const stderr = captureStream();
  let spawned = false;
  const spawnImpl = () => {
    spawned = true;
    throw new Error("must not spawn");
  };

  assert.equal(
    await runTestRunner({ args: ["--help"], stdout, stderr, spawnImpl }),
    0
  );
  assert.match(stdout.text, /Usage: npm run test:release/);
  assert.equal(
    await runTestRunner({
      args: ["does-not-exist"],
      stdout,
      stderr,
      spawnImpl
    }),
    2
  );
  assert.match(stderr.text, /No release test files matched/);
  assert.equal(spawned, false);
});

test("runTestRunner propagates child failure and coverage gate failure", async () => {
  const stdout = captureStream();
  const stderr = captureStream();

  assert.equal(
    await runTestRunner({
      args: ["policy"],
      stdout,
      stderr,
      spawnImpl: fakeSpawn({ output: "failed\n", code: 7 })
    }),
    7
  );
  assert.equal(
    await runTestRunner({
      args: ["--coverage", "policy"],
      stdout,
      stderr,
      spawnImpl: fakeSpawn({
        output: "ℹ all files | 10.00 | 10.00 | 10.00 | \n",
        code: 0
      })
    }),
    1
  );
  assert.match(stderr.text, /Release coverage gate failed/);
});

test("test runner CLI executes a real targeted Node test process", () => {
  const result = spawnSync(
    process.execPath,
    [join(HERE, "test-runner.mjs"), "policy"],
    {
      cwd: REPO_ROOT,
      encoding: "utf8",
      shell: false,
      timeout: 30_000
    }
  );

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /pass [1-9]\d*/);
  assert.match(result.stdout, /fail 0/);
});
