import { spawn } from "node:child_process";

export const ALLOWED_COMMANDS = Object.freeze(["git", "gh", "npm", "node"]);

export class CommandError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "CommandError";
    this.code = details.code ?? "COMMAND_FAILED";
    this.command = details.command ?? null;
    this.args = Object.freeze([...(details.args ?? [])]);
    this.exitCode = details.exitCode ?? null;
    this.signal = details.signal ?? null;
    this.stdoutSummary = details.stdoutSummary ?? "";
    this.stderrSummary = details.stderrSummary ?? "";
  }
}

export function redactText(text, secrets = []) {
  let redacted = String(text ?? "");
  for (const secret of [...secrets].sort((a, b) => b.length - a.length)) {
    if (typeof secret === "string" && secret !== "") {
      redacted = redacted.split(secret).join("[redacted]");
    }
  }
  const tokenPattern = new RegExp(
    "\\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|" +
      "git" +
      "hub_pat_[A-Za-z0-9_]{20,})\\b",
    "g"
  );
  return redacted
    .replace(/(https?:\/\/)[^/\s:@]+(?::[^/\s@]*)?@/g, "$1[redacted]@")
    .replace(/Authorization:\s*(?:Bearer|Basic)\s+[^\s]+/gi, "Authorization: [redacted]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/g, "Bearer [redacted]")
    .replace(tokenPattern, "[redacted]")
    .replace(
      /\b(token|password|secret|api[_-]?key)\s*[:=]\s*[^\s,;]+/gi,
      "$1=[redacted]"
    );
}

export function summarizeCommandOutput(text, options = {}) {
  const maxLines = options.maxLines ?? 40;
  const maxChars = options.maxChars ?? 4000;
  const normalized = String(text ?? "").replace(/\r\n/g, "\n").trimEnd();
  if (normalized === "") {
    return "";
  }
  const lines = normalized.split("\n");
  let summary = lines.slice(-maxLines).join("\n");
  if (lines.length > maxLines) {
    summary = `[truncated ${lines.length - maxLines} earlier lines]\n${summary}`;
  }
  if (summary.length > maxChars) {
    summary = `[truncated output]\n${summary.slice(-maxChars)}`;
  }
  return summary;
}

export function formatCommand(command, args, secrets = []) {
  return [command, ...args]
    .map((part) => {
      const redacted = redactText(part, secrets);
      return /\s/.test(redacted) ? JSON.stringify(redacted) : redacted;
    })
    .join(" ");
}

function validateCommand(command, args) {
  if (!ALLOWED_COMMANDS.includes(command)) {
    throw new CommandError(`Command is not allowed: ${command}.`, {
      code: "COMMAND_NOT_ALLOWED",
      command,
      args
    });
  }
  if (!Array.isArray(args) || args.some((arg) => typeof arg !== "string" || arg.includes("\0"))) {
    throw new CommandError("Command arguments must be strings without NUL bytes.", {
      code: "COMMAND_ARGUMENT_INVALID",
      command,
      args: Array.isArray(args) ? args.filter((arg) => typeof arg === "string") : []
    });
  }
}

export function quoteWindowsArg(arg) {
  if (arg === "") {
    return '""';
  }
  if (!/[\s"]/.test(arg)) {
    return arg;
  }
  return `"${arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, "$1$1")}"`;
}

export function commandSpec(command, args, platform = process.platform, env = process.env) {
  validateCommand(command, args);
  if (platform !== "win32") {
    return Object.freeze({
      file: command,
      args: Object.freeze([...args]),
      options: Object.freeze({ shell: false, windowsHide: true })
    });
  }
  if (command === "npm") {
    if (args.some((arg) => /["%\r\n&|<>^]/.test(arg))) {
      throw new CommandError("Unsafe argument for Windows npm command.", {
        code: "COMMAND_ARGUMENT_INVALID",
        command,
        args
      });
    }
    const commandLine = ["npm.cmd", ...args].map(quoteWindowsArg).join(" ");
    return Object.freeze({
      file: env.ComSpec || env.COMSPEC || "cmd.exe",
      args: Object.freeze(["/d", "/s", "/c", commandLine]),
      options: Object.freeze({ shell: false, windowsHide: true })
    });
  }
  return Object.freeze({
    file: `${command}.exe`,
    args: Object.freeze([...args]),
    options: Object.freeze({ shell: false, windowsHide: true })
  });
}

export function createCommandRunner(options = {}) {
  const spawnImpl = options.spawnImpl ?? spawn;
  const defaultCwd = options.cwd;
  const defaultEnv = options.env ?? process.env;
  const secrets = options.secrets ?? [];
  const onEvent = options.onEvent ?? (() => {});
  const platform = options.platform ?? process.platform;

  return async function run(command, args, runOptions = {}) {
    validateCommand(command, args);
    const spec = commandSpec(command, args, platform, runOptions.env ?? defaultEnv);
    const startedAt = Date.now();
    onEvent({
      type: "command:start",
      command,
      args: args.map((arg) => redactText(arg, secrets))
    });

    const result = await new Promise((resolve, reject) => {
      let child;
      try {
        child = spawnImpl(spec.file, [...spec.args], {
          ...spec.options,
          cwd: runOptions.cwd ?? defaultCwd,
          env: runOptions.env ?? defaultEnv
        });
      } catch (error) {
        reject(error);
        return;
      }

      let stdout = "";
      let stderr = "";
      let settled = false;
      let timedOut = false;
      let timeoutTimer = null;
      let killTimer = null;

      const finish = (callback, value) => {
        if (settled) {
          return;
        }
        settled = true;
        if (timeoutTimer !== null) {
          clearTimeout(timeoutTimer);
        }
        if (killTimer !== null) {
          clearTimeout(killTimer);
        }
        callback(value);
      };

      child.stdout?.on("data", (chunk) => {
        stdout += chunk.toString();
      });
      child.stderr?.on("data", (chunk) => {
        stderr += chunk.toString();
      });
      child.on("error", (error) => {
        finish(reject, error);
      });
      child.on("close", (code, signal) => {
        finish(resolve, {
          command,
          args: [...args],
          code,
          signal,
          stdout,
          stderr,
          timedOut,
          durationMs: Date.now() - startedAt
        });
      });

      if (runOptions.timeoutMs !== undefined) {
        timeoutTimer = setTimeout(() => {
          timedOut = true;
          child.kill("SIGTERM");
          killTimer = setTimeout(() => child.kill("SIGKILL"), 1000);
        }, runOptions.timeoutMs);
      }

      if (child.stdin) {
        child.stdin.on?.("error", () => {
          // The child close and error handlers report the command outcome.
          // A broken stdin pipe must not crash the release process.
        });
        child.stdin.end(runOptions.input ?? "");
      }
    }).catch((error) => {
      const notFound = error?.code === "ENOENT";
      throw new CommandError(
        notFound
          ? `Required command was not found: ${command}. Install it and rerun.`
          : `Could not start command: ${formatCommand(command, args, secrets)}.`,
        {
          code: notFound ? "COMMAND_NOT_FOUND" : "COMMAND_START_FAILED",
          command,
          args: args.map((arg) => redactText(arg, secrets)),
          stderrSummary: summarizeCommandOutput(redactText(error?.message, secrets))
        }
      );
    });

    onEvent({
      type: "command:finish",
      command,
      args: args.map((arg) => redactText(arg, secrets)),
      code: result.code,
      signal: result.signal,
      durationMs: result.durationMs
    });

    if (result.timedOut) {
      throw new CommandError(
        `Command timed out: ${formatCommand(command, args, secrets)}.`,
        {
          code: "COMMAND_TIMEOUT",
          command,
          args: args.map((arg) => redactText(arg, secrets)),
          exitCode: result.code,
          signal: result.signal,
          stdoutSummary: summarizeCommandOutput(redactText(result.stdout, secrets)),
          stderrSummary: summarizeCommandOutput(redactText(result.stderr, secrets))
        }
      );
    }

    if (runOptions.check !== false && result.code !== 0) {
      const stderrSummary = summarizeCommandOutput(
        redactText(result.stderr, secrets)
      );
      throw new CommandError(
        [
          `Command failed: ${formatCommand(command, args, secrets)} ` +
            `(exit ${result.code ?? result.signal ?? "unknown"}).`,
          stderrSummary
        ]
          .filter(Boolean)
          .join("\n"),
        {
          command,
          args: args.map((arg) => redactText(arg, secrets)),
          exitCode: result.code,
          signal: result.signal,
          stdoutSummary: summarizeCommandOutput(
            redactText(result.stdout, secrets)
          ),
          stderrSummary
        }
      );
    }
    return Object.freeze(result);
  };
}
