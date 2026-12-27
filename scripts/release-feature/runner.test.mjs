import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";

import {
  CommandError,
  commandSpec,
  createCommandRunner,
  redactText,
  summarizeCommandOutput
} from "./runner.mjs";

function fakeSpawn(result, calls = []) {
  return (file, args, options) => {
    calls.push({ file, args, options });
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdin = {
      input: null,
      end(input) {
        this.input = input;
      }
    };
    child.kill = (signal) => {
      child.killedWith = signal;
      queueMicrotask(() => child.emit("close", null, signal));
    };
    if (result.neverClose !== true) {
      queueMicrotask(() => {
        if (result.error) {
          child.emit("error", result.error);
          return;
        }
        if (result.stdout) {
          child.stdout.emit("data", Buffer.from(result.stdout));
        }
        if (result.stderr) {
          child.stderr.emit("data", Buffer.from(result.stderr));
        }
        child.emit("close", result.code ?? 0, result.signal ?? null);
      });
    }
    return child;
  };
}

test("commandSpec uses argument arrays without a shell", () => {
  assert.deepEqual(commandSpec("git", ["status", "--short"], "linux"), {
    file: "git",
    args: ["status", "--short"],
    options: { shell: false, windowsHide: true }
  });
  assert.equal(commandSpec("gh", ["auth", "status"], "win32").file, "gh.exe");
  assert.deepEqual(
    commandSpec("npm", ["run", "predeploy"], "win32", { ComSpec: "cmd.exe" })
      .args,
    ["/d", "/s", "/c", "npm.cmd run predeploy"]
  );
  assert.throws(
    () => commandSpec("npm", ["run", "x&calc"], "win32"),
    CommandError
  );
  assert.throws(() => commandSpec("sh", ["-c", "echo hi"], "linux"), CommandError);
});

test("redactText removes credentials and known tokens", () => {
  const token = "ghp_" + "a".repeat(30);
  const text =
    `https://user:secret@example.com/repo.git Authorization: Bearer abcdefghijklmnop ` +
    `${token} password=hunter2 exact-secret`;
  const redacted = redactText(text, ["exact-secret"]);
  assert.equal(redacted.includes("secret@example"), false);
  assert.equal(redacted.includes("abcdefghijklmnop"), false);
  assert.equal(redacted.includes(token), false);
  assert.equal(redacted.includes("hunter2"), false);
  assert.equal(redacted.includes("exact-secret"), false);
  assert.match(redacted, /\[redacted\]/);
});

test("summarizeCommandOutput keeps the bounded tail", () => {
  const text = Array.from({ length: 5 }, (_, index) => `line ${index}`).join("\n");
  assert.equal(
    summarizeCommandOutput(text, { maxLines: 2, maxChars: 100 }),
    "[truncated 3 earlier lines]\nline 3\nline 4"
  );
});

test("runner returns output and emits redacted events", async () => {
  const calls = [];
  const events = [];
  const run = createCommandRunner({
    spawnImpl: fakeSpawn({ stdout: "ok\n" }, calls),
    secrets: ["secret-value"],
    onEvent: (event) => events.push(event)
  });
  const result = await run("git", ["remote", "get-url", "secret-value"]);
  assert.equal(result.stdout, "ok\n");
  assert.equal(calls[0].options.shell, false);
  assert.deepEqual(events[0].args, ["remote", "get-url", "[redacted]"]);
  assert.equal(events[1].type, "command:finish");
});

test("runner failure includes redacted stderr summary", async () => {
  const run = createCommandRunner({
    spawnImpl: fakeSpawn({ code: 2, stderr: "token=abc123 failed\n" })
  });
  await assert.rejects(
    () => run("gh", ["api", "repos/example/project"]),
    (error) =>
      error instanceof CommandError &&
      error.exitCode === 2 &&
      error.stderrSummary.includes("token=[redacted]") &&
      !error.message.includes("abc123")
  );
});

test("runner can return non-zero results when check is false", async () => {
  const run = createCommandRunner({
    spawnImpl: fakeSpawn({ code: 1, stderr: "not found\n" })
  });
  const result = await run("git", ["show-ref"], { check: false });
  assert.equal(result.code, 1);
});

test("runner ignores broken stdin pipe errors", async () => {
  const spawnImpl = () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdin = new EventEmitter();
    child.stdin.end = (input) => {
      child.stdin.input = input;
      queueMicrotask(() => {
        child.stdin.emit(
          "error",
          Object.assign(new Error("write EPIPE"), { code: "EPIPE" })
        );
        child.stdout.emit("data", Buffer.from("ok\n"));
        child.emit("close", 0, null);
      });
    };
    child.kill = () => {};
    return child;
  };
  const run = createCommandRunner({ spawnImpl });
  const result = await run("git", ["ls-remote", "origin"], {
    input: "refs\n"
  });
  assert.equal(result.code, 0);
  assert.equal(result.stdout, "ok\n");
});

test("runner reports missing commands and timeouts", async () => {
  const missing = createCommandRunner({
    spawnImpl: fakeSpawn({
      error: Object.assign(new Error("missing"), { code: "ENOENT" })
    })
  });
  await assert.rejects(
    () => missing("gh", ["auth", "status"]),
    (error) => error instanceof CommandError && error.code === "COMMAND_NOT_FOUND"
  );

  const hanging = createCommandRunner({
    spawnImpl: fakeSpawn({ neverClose: true })
  });
  await assert.rejects(
    () => hanging("git", ["fetch"], { timeoutMs: 5 }),
    (error) => error instanceof CommandError && error.code === "COMMAND_TIMEOUT"
  );
});
