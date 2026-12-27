import path from "node:path";
import { createInterface } from "node:readline/promises";

import { ArgsError, parseReleaseArgs } from "./args.mjs";
import { collectSecrets, createReleaseLog } from "./logging.mjs";
import { formatReleaseHelp, runOrchestration } from "./orchestrator.mjs";
import {
  createEventWriter,
  formatFailure,
  ReleaseFailure,
  shouldUseColor
} from "./output.mjs";
import { POLICY } from "./policy.mjs";
import { createCommandRunner } from "./runner.mjs";

const TERMINAL_EVENT_TYPES = new Set([
  "release:dry-run-complete",
  "release:failed",
  "release:success",
  "unlock:dry-run-complete",
  "unlock:no-lock",
  "unlock:success"
]);

function failureStage(args) {
  return args?.mode === "unlock" ? "unlock" : "preflight";
}

function makeFailure(stage, code, message, instructions, evidence = {}, cause) {
  return new ReleaseFailure({
    stage,
    code,
    message,
    instructions,
    evidence,
    stateChanged: [],
    cause
  });
}

function reportFailure(options) {
  const {
    failure,
    json,
    color,
    secrets,
    stdout,
    stderr,
    now,
    logPath = null,
    alreadyEmittedJson = false
  } = options;

  if (json) {
    if (!alreadyEmittedJson) {
      const writeEvent = createEventWriter({
        write: (text) => stdout.write(text),
        json: true,
        color: false,
        secrets,
        now
      });
      writeEvent({
        stage: failure.stage,
        type: "release:failed",
        message: failure.message,
        evidence: {
          code: failure.code,
          exitCode: failure.exitCode,
          stateChanged: [...failure.stateChanged],
          ...failure.evidence,
          ...(logPath ? { logPath } : {})
        }
      });
    }
    return failure.exitCode;
  }

  stderr.write(formatFailure(failure, { color, secrets }));
  if (logPath) {
    stderr.write(`Log: ${logPath}\n`);
  }
  return failure.exitCode;
}

function createPrompt({ stdin, stderr, interactive }) {
  return async function prompt(question) {
    const readline = createInterface({
      input: stdin,
      output: stderr,
      terminal: interactive && typeof stdin.setRawMode === "function"
    });
    try {
      return await readline.question(question);
    } catch {
      return "";
    } finally {
      readline.close();
    }
  };
}

async function resolveGitDirectory({ cwd, env, secrets }) {
  const run = createCommandRunner({ cwd, env, secrets });
  const result = await run("git", ["rev-parse", "--absolute-git-dir"], { cwd });
  const gitDirectory = result.stdout.trim();
  if (gitDirectory === "") {
    throw new Error("Git directory could not be determined.");
  }
  return gitDirectory;
}

function installInterruptHandlers(options) {
  const {
    signalEmitter,
    json,
    color,
    secrets,
    stdout,
    stderr,
    now,
    getLog,
    exitImpl
  } = options;
  let interrupting = false;
  const handlers = new Map();

  for (const signal of ["SIGINT", "SIGTERM"]) {
    const handler = () => {
      if (interrupting) {
        return;
      }
      interrupting = true;
      void (async () => {
        const log = getLog();
        const logPath = log?.path ?? null;
        const message = `Release interrupted by ${signal}.`;
        if (json) {
          const writeEvent = createEventWriter({
            write: (text) => stdout.write(text),
            json: true,
            color: false,
            secrets,
            now
          });
          writeEvent({
            stage: "interrupt",
            type: "release:interrupted",
            message,
            evidence: {
              code: "INTERRUPTED",
              exitCode: POLICY.exitCodes.interrupt,
              signal,
              logPath,
              resume:
                "Rerun the same command to resume; the release lock is " +
                "held through failures."
            }
          });
        } else {
          const title = color
            ? "\u001b[31;1mRELEASE INTERRUPTED\u001b[0m"
            : "RELEASE INTERRUPTED";
          stderr.write(
            `${title}\n` +
              `Signal: ${signal}\n` +
              `Exit code: ${POLICY.exitCodes.interrupt}\n` +
              "State changed: unknown; the release lock may be held.\n" +
              "What to do:\n" +
              "1. Rerun the same command to resume.\n" +
              "2. Use --unlock only if the lock is abandoned.\n"
          );
          if (logPath) {
            stderr.write(`Log: ${logPath}\n`);
          }
        }
        try {
          await log?.flush();
        } catch {
          // The interrupt exit code is the useful signal here.
        }
        exitImpl(POLICY.exitCodes.interrupt);
      })();
    };
    handlers.set(signal, handler);
    signalEmitter.on(signal, handler);
  }

  return function removeInterruptHandlers() {
    for (const [signal, handler] of handlers) {
      if (typeof signalEmitter.off === "function") {
        signalEmitter.off(signal, handler);
      } else {
        signalEmitter.removeListener(signal, handler);
      }
    }
  };
}

export async function runReleaseCli(options = {}) {
  const argv = options.argv ?? process.argv.slice(2);
  const cwd = options.cwd ?? process.cwd();
  const env = options.env ?? process.env;
  const stdin = options.stdin ?? process.stdin;
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;
  const now = options.now ?? (() => new Date());
  const policy = options.policy ?? POLICY;
  const signalEmitter = options.signalEmitter ?? process;
  const exitImpl = options.exitImpl ?? ((code) => process.exit(code));
  const resolveGitDirectoryImpl =
    options.resolveGitDirectoryImpl ?? resolveGitDirectory;
  const createLogImpl = options.createLogImpl ?? createReleaseLog;
  const runOrchestrationImpl =
    options.runOrchestrationImpl ?? runOrchestration;

  let args;
  try {
    args = parseReleaseArgs(argv, policy);
  } catch (error) {
    const json = argv.some(
      (arg) => arg === "--json" || arg.startsWith("--json=")
    );
    const secrets = collectSecrets(env);
    const color = shouldUseColor({
      env,
      json,
      isTTY: stdout.isTTY === true
    });
    const failure =
      error instanceof ArgsError
        ? makeFailure(
            "preflight",
            error.code,
            error.message,
            ["Run npm run release:feature -- --help and fix the arguments."],
            { issues: [...error.issues] },
            error
          )
        : makeFailure(
            "preflight",
            "UNEXPECTED_ERROR",
            `Unexpected release error: ${error?.message ?? String(error)}`,
            ["Run npm run release:feature -- --help and rerun the command."],
            { errorName: error?.name ?? typeof error },
            error
          );
    return reportFailure({
      failure,
      json,
      color,
      secrets,
      stdout,
      stderr,
      now
    });
  }

  if (args.help) {
    stdout.write(formatReleaseHelp(policy));
    return 0;
  }

  const secrets = collectSecrets(env);
  const json = args.json;
  const color = shouldUseColor({
    env,
    json,
    isTTY: stdout.isTTY === true
  });
  const interactive = stdin.isTTY === true && stdout.isTTY === true;
  const stage = failureStage(args);
  let log = null;
  let removeInterruptHandlers = () => {};

  try {
    let gitDirectory;
    try {
      gitDirectory = await resolveGitDirectoryImpl({ cwd, env, secrets });
      if (typeof gitDirectory !== "string" || gitDirectory.trim() === "") {
        throw new Error("Git directory could not be determined.");
      }
    } catch (error) {
      const failure = makeFailure(
        stage,
        "REPOSITORY_ROOT_MISSING",
        "Release command must run inside a Git repository.",
        [
          "Change into the repository clone.",
          "Rerun the same release command."
        ],
        { cwd },
        error
      );
      return reportFailure({
        failure,
        json,
        color,
        secrets,
        stdout,
        stderr,
        now
      });
    }

    const directory = path.join(
      gitDirectory,
      ...policy.logDirectoryName.split("/")
    );
    try {
      log = await createLogImpl({
        directory,
        tag: args.tag ?? (args.mode === "unlock" ? "unlock" : "release"),
        secrets,
        policy,
        failureStage: stage,
        now
      });
    } catch (error) {
      const failure =
        error instanceof ReleaseFailure
          ? error
          : makeFailure(
              stage,
              "LOG_CREATE_FAILED",
              `Release log could not be created: ${
                error?.message ?? String(error)
              }`,
              [
                "Fix the Git directory permissions.",
                "Rerun the same release command."
              ],
              { directory },
              error
            );
      return reportFailure({
        failure,
        json,
        color,
        secrets,
        stdout,
        stderr,
        now
      });
    }

    const writeEvent = createEventWriter({
      write: (text) => stdout.write(text),
      json,
      color,
      secrets,
      now
    });
    const emit = (event) => {
      if (TERMINAL_EVENT_TYPES.has(event.type)) {
        writeEvent({
          ...event,
          evidence: {
            ...(event.evidence ?? {}),
            logPath: log.path
          }
        });
        return;
      }
      writeEvent(event);
    };

    removeInterruptHandlers = installInterruptHandlers({
      signalEmitter,
      json,
      color,
      secrets,
      stdout,
      stderr,
      now,
      getLog: () => log,
      exitImpl
    });

    const prompt =
      options.promptImpl ?? createPrompt({ stdin, stderr, interactive });

    let result;
    try {
      result = await runOrchestrationImpl({
        args,
        cwd,
        env,
        secrets,
        interactive,
        color,
        log,
        emit,
        prompt,
        writePlan: (text) => stdout.write(text),
        writeSuccess: (text) => stdout.write(text),
        writeText: (text) => stdout.write(text),
        policy
      });
    } catch (error) {
      if (error instanceof ReleaseFailure) {
        return reportFailure({
          failure: error,
          json,
          color,
          secrets,
          stdout,
          stderr,
          now,
          logPath: log.path,
          alreadyEmittedJson: true
        });
      }
      const failure = makeFailure(
        stage,
        "UNEXPECTED_ERROR",
        `Unexpected release error: ${error?.message ?? String(error)}`,
        [
          "Inspect the release log.",
          "Rerun the same release command to resume, or use the explicit " +
            "unlock flow if the lock is abandoned."
        ],
        { errorName: error?.name ?? typeof error },
        error
      );
      return reportFailure({
        failure,
        json,
        color,
        secrets,
        stdout,
        stderr,
        now,
        logPath: log.path
      });
    }

    if (!json) {
      stdout.write(`Log: ${result?.logPath ?? log.path}\n`);
    }
    return 0;
  } finally {
    removeInterruptHandlers();
  }
}
