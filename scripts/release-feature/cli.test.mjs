import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import path from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";

import { runReleaseCli } from "./cli.mjs";
import { ReleaseFailure } from "./output.mjs";

const LOG_PATH = "/repo/.git/release-feature/logs/test.log";
const VALID_ARGV = [
  "--deployment-branches",
  "main=main,gh=gh-deploy"
];

function fakeStream(isTTY = false) {
  return {
    isTTY,
    text: "",
    write(chunk) {
      this.text += String(chunk);
      return true;
    }
  };
}

function fakeLog() {
  return {
    path: LOG_PATH,
    events: [],
    flushed: false,
    write(event) {
      this.events.push(event);
    },
    async flush() {
      this.flushed = true;
      return true;
    }
  };
}

function harness(overrides = {}) {
  const stdin = fakeStream(true);
  const stdout = fakeStream(true);
  const stderr = fakeStream(true);
  const log = fakeLog();
  const calls = {
    createLog: [],
    orchestration: [],
    exits: []
  };
  const options = {
    argv: [...VALID_ARGV],
    cwd: "/repo",
    env: {},
    stdin,
    stdout,
    stderr,
    now: () => new Date("2026-12-27T12:00:00.000Z"),
    signalEmitter: new EventEmitter(),
    exitImpl: (code) => calls.exits.push(code),
    resolveGitDirectoryImpl: async () => "/repo/.git",
    createLogImpl: async (input) => {
      calls.createLog.push(input);
      return log;
    },
    runOrchestrationImpl: async (input) => {
      calls.orchestration.push(input);
      return { logPath: LOG_PATH };
    },
    ...overrides
  };
  return { stdin, stdout, stderr, log, calls, options };
}

test("help prints usage without creating a log or running orchestration", async () => {
  const { stdout, stderr, calls, options } = harness({ argv: ["--help"] });

  const code = await runReleaseCli(options);

  assert.equal(code, 0);
  assert.match(stdout.text, /npm run release:feature/);
  assert.match(stdout.text, /--deployment-branches/);
  assert.equal(stderr.text, "");
  assert.deepEqual(calls.createLog, []);
  assert.deepEqual(calls.orchestration, []);
});

test("invalid arguments fail in human mode before orchestration", async () => {
  const { stdout, stderr, calls, options } = harness({ argv: [] });

  const code = await runReleaseCli(options);

  assert.equal(code, 2);
  assert.equal(stdout.text, "");
  assert.match(stderr.text, /RELEASE FAILED/);
  assert.match(stderr.text, /--deployment-branches is required/);
  assert.match(stderr.text, /Exit code: 2/);
  assert.deepEqual(calls.orchestration, []);
});

test("invalid arguments fail as one JSON event in JSON mode", async () => {
  const { stdout, stderr, options } = harness({
    argv: ["--json"]
  });

  const code = await runReleaseCli(options);

  assert.equal(code, 2);
  assert.equal(stderr.text, "");
  const event = JSON.parse(stdout.text);
  assert.equal(event.schemaVersion, 1);
  assert.equal(event.timestamp, "2026-12-27T12:00:00.000Z");
  assert.equal(event.type, "release:failed");
  assert.equal(event.stage, "preflight");
  assert.equal(event.evidence.code, "ARGUMENT_INVALID");
  assert.equal(event.evidence.exitCode, 2);
  assert.match(event.evidence.issues.join("\n"), /deployment-branches/);
});

test("human success wires writers, secrets, color, log, and prompt", async () => {
  const secret = "super-secret-value";
  const { stdout, stderr, log, calls, options } = harness({
    env: { GH_TOKEN: secret, FORCE_COLOR: "1" },
    runOrchestrationImpl: async (input) => {
      calls.orchestration.push(input);
      input.emit({
        stage: "preflight",
        type: "release:start",
        message: `Starting with ${secret}.`
      });
      input.writePlan("RELEASE PLAN\n");
      input.writeSuccess("RELEASE COMPLETE\n");
      return { logPath: LOG_PATH };
    }
  });

  const code = await runReleaseCli(options);

  assert.equal(code, 0);
  assert.equal(stderr.text, "");
  assert.match(stdout.text, /\[preflight\] Starting with \[redacted\]\./);
  assert.doesNotMatch(stdout.text, new RegExp(secret));
  assert.match(stdout.text, /RELEASE PLAN/);
  assert.match(stdout.text, /RELEASE COMPLETE/);
  assert.match(stdout.text, new RegExp(`Log: ${LOG_PATH}`));
  assert.equal(calls.createLog.length, 1);
  assert.equal(
    calls.createLog[0].directory,
    path.join("/repo/.git", "release-feature", "logs")
  );
  assert.equal(calls.createLog[0].tag, "release");
  assert.equal(calls.createLog[0].failureStage, "preflight");
  assert.deepEqual(calls.createLog[0].secrets, [secret]);
  assert.equal(calls.orchestration.length, 1);
  assert.equal(calls.orchestration[0].interactive, true);
  assert.equal(calls.orchestration[0].color, true);
  assert.equal(calls.orchestration[0].log, log);
  assert.equal(typeof calls.orchestration[0].prompt, "function");
  assert.equal(typeof calls.orchestration[0].writeText, "function");
});

test("JSON terminal events include the retained log path", async () => {
  const { stdout, stderr, options } = harness({
    argv: [...VALID_ARGV, "--yes", "--json"],
    runOrchestrationImpl: async (input) => {
      input.emit({
        stage: "preflight",
        type: "release:start",
        message: "Starting release preflight."
      });
      input.emit({
        stage: "deploy",
        type: "release:success",
        message: "Release complete.",
        evidence: { tag: "feature/example-1" }
      });
      return { logPath: LOG_PATH };
    }
  });

  const code = await runReleaseCli(options);

  assert.equal(code, 0);
  assert.equal(stderr.text, "");
  const events = stdout.text.trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(events.length, 2);
  assert.equal(events[0].evidence, undefined);
  assert.equal(events[1].evidence.tag, "feature/example-1");
  assert.equal(events[1].evidence.logPath, LOG_PATH);
  assert.doesNotMatch(stdout.text, /^Log:/m);
});

test("orchestration failure returns the stage exit code in human mode", async () => {
  const failure = new ReleaseFailure({
    stage: "workflow",
    code: "SYNC_FAILED",
    message: "Sync failed.",
    instructions: ["Rerun the same command."],
    stateChanged: ["sync workflow dispatched"]
  });
  const { stdout, stderr, options } = harness({
    runOrchestrationImpl: async (input) => {
      input.emit({
        stage: "workflow",
        type: "release:failed",
        message: "Sync failed.",
        evidence: { code: "SYNC_FAILED", exitCode: 5 }
      });
      throw failure;
    }
  });

  const code = await runReleaseCli(options);

  assert.equal(code, 5);
  assert.match(stdout.text, /\[workflow\] Sync failed\./);
  assert.match(stderr.text, /RELEASE FAILED/);
  assert.match(stderr.text, /Stage: workflow/);
  assert.match(stderr.text, /Exit code: 5/);
  assert.match(stderr.text, new RegExp(`Log: ${LOG_PATH}`));
});

test("orchestration failure is not duplicated in JSON mode", async () => {
  const failure = new ReleaseFailure({
    stage: "deploy",
    code: "SMOKE_FAILED",
    message: "Smoke failed.",
    instructions: ["Rerun the same command."],
    stateChanged: ["sync pull requests merged"]
  });
  const { stdout, stderr, options } = harness({
    argv: [...VALID_ARGV, "--yes", "--json"],
    runOrchestrationImpl: async (input) => {
      input.emit({
        stage: "deploy",
        type: "release:failed",
        message: "Smoke failed.",
        evidence: { code: "SMOKE_FAILED", exitCode: 7 }
      });
      throw failure;
    }
  });

  const code = await runReleaseCli(options);

  assert.equal(code, 7);
  assert.equal(stderr.text, "");
  const events = stdout.text.trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(events.length, 1);
  assert.equal(events[0].type, "release:failed");
  assert.equal(events[0].evidence.logPath, LOG_PATH);
});

test("missing Git repository uses the unlock exit code for unlock mode", async () => {
  const { stdout, stderr, calls, options } = harness({
    argv: [...VALID_ARGV, "--unlock"],
    resolveGitDirectoryImpl: async () => {
      throw new Error("not a git repository");
    }
  });

  const code = await runReleaseCli(options);

  assert.equal(code, 8);
  assert.equal(stdout.text, "");
  assert.match(stderr.text, /Stage: unlock/);
  assert.match(stderr.text, /must run inside a Git repository/);
  assert.deepEqual(calls.createLog, []);
  assert.deepEqual(calls.orchestration, []);
});

test("retained log creation failure is reported before orchestration", async () => {
  const failure = new ReleaseFailure({
    stage: "preflight",
    code: "LOG_CREATE_FAILED",
    message: "Release log could not be created.",
    instructions: ["Fix permissions and rerun."],
    evidence: { path: LOG_PATH }
  });
  const { stderr, calls, options } = harness({
    argv: [...VALID_ARGV, "--tag", "feature/example-1"],
    createLogImpl: async (input) => {
      calls.createLog.push(input);
      throw failure;
    }
  });

  const code = await runReleaseCli(options);

  assert.equal(code, 2);
  assert.equal(calls.createLog[0].tag, "feature/example-1");
  assert.match(stderr.text, /LOG_CREATE_FAILED|Release log could not/);
  assert.deepEqual(calls.orchestration, []);
});

test("prompt reads one line from stdin and writes the question to stderr", async () => {
  const stdin = new PassThrough();
  stdin.isTTY = true;
  let answer = null;
  const { stderr, options } = harness({
    stdin,
    runOrchestrationImpl: async (input) => {
      const answerPromise = input.prompt("Type RELEASE to continue: ");
      stdin.write("RELEASE\n");
      answer = await answerPromise;
      return { logPath: LOG_PATH };
    }
  });

  const code = await runReleaseCli(options);

  assert.equal(code, 0);
  assert.equal(answer, "RELEASE");
  assert.match(stderr.text, /Type RELEASE to continue:/);
});

test("unexpected orchestration errors become JSON failures", async () => {
  const { stdout, stderr, options } = harness({
    argv: [...VALID_ARGV, "--yes", "--json"],
    runOrchestrationImpl: async () => {
      throw new Error("boom");
    }
  });

  const code = await runReleaseCli(options);

  assert.equal(code, 2);
  assert.equal(stderr.text, "");
  const event = JSON.parse(stdout.text);
  assert.equal(event.type, "release:failed");
  assert.equal(event.evidence.code, "UNEXPECTED_ERROR");
  assert.equal(event.evidence.logPath, LOG_PATH);
  assert.match(event.message, /boom/);
});

test("SIGINT reports the interrupt, flushes the log, and exits 130", async () => {
  const signalEmitter = new EventEmitter();
  let markStarted;
  const started = new Promise((resolve) => {
    markStarted = resolve;
  });
  let markExited;
  const exited = new Promise((resolve) => {
    markExited = resolve;
  });
  const { stderr, log, options } = harness({
    signalEmitter,
    exitImpl: (code) => markExited(code),
    runOrchestrationImpl: async () => {
      markStarted();
      return new Promise(() => {});
    }
  });

  void runReleaseCli(options);
  await started;
  signalEmitter.emit("SIGINT");
  const code = await exited;

  assert.equal(code, 130);
  assert.equal(log.flushed, true);
  assert.match(stderr.text, /RELEASE INTERRUPTED/);
  assert.match(stderr.text, /Signal: SIGINT/);
  assert.match(stderr.text, /release lock may be held/);
  assert.match(stderr.text, new RegExp(`Log: ${LOG_PATH}`));
});
