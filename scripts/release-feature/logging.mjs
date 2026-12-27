import {
  appendFile as fsAppendFile,
  mkdir as fsMkdir,
  readdir as fsReaddir,
  rm as fsRm
} from "node:fs/promises";
import path from "node:path";

import {
  logFileName,
  redactValue,
  ReleaseFailure,
  selectLogsToDelete
} from "./output.mjs";
import { assertPolicy, POLICY } from "./policy.mjs";

const SECRET_KEY_PATTERN = /token|password|secret|authorization|api[_-]?key/i;

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function dateValue(now) {
  const value = typeof now === "function" ? now() : now ?? new Date();
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new TypeError("Release log time is invalid.");
  }
  return date;
}

function logFailure(message, options = {}) {
  return new ReleaseFailure({
    stage: options.stage ?? "preflight",
    code: options.code ?? "LOG_FAILED",
    message,
    instructions: options.instructions ?? [
      "Check disk space and permissions for the repository .git directory.",
      "Rerun the same release command."
    ],
    evidence: options.evidence ?? {},
    stateChanged: options.stateChanged ?? [],
    cause: options.cause
  });
}

export function collectSecrets(env = process.env) {
  if (!isRecord(env)) {
    throw new TypeError("Secret collection requires an environment object.");
  }
  const secrets = [];
  for (const [key, value] of Object.entries(env)) {
    if (
      SECRET_KEY_PATTERN.test(key) &&
      typeof value === "string" &&
      value.length >= 8 &&
      !secrets.includes(value)
    ) {
      secrets.push(value);
    }
  }
  return Object.freeze(secrets);
}

export async function createReleaseLog(options = {}) {
  const policy = options.policy ?? POLICY;
  assertPolicy(policy);
  if (typeof options.directory !== "string" || options.directory === "") {
    throw new TypeError("Release log directory is required.");
  }
  const directory = options.directory;
  const tag = options.tag ?? "release";
  const secrets = options.secrets ?? [];
  const failureStage = options.failureStage ?? "preflight";
  const appendFile = options.appendFile ?? fsAppendFile;
  const mkdir = options.mkdir ?? fsMkdir;
  const readdir = options.readdir ?? fsReaddir;
  const rm = options.rm ?? fsRm;
  for (const [name, value] of Object.entries({ appendFile, mkdir, readdir, rm })) {
    if (typeof value !== "function") {
      throw new TypeError(`Release log ${name} must be a function.`);
    }
  }

  const startedAt = dateValue(options.now);
  const fileName = logFileName(startedAt, tag);
  const filePath = path.join(directory, fileName);

  try {
    await mkdir(directory, { recursive: true });
    await appendFile(filePath, "", "utf8");
  } catch (error) {
    throw logFailure("Release log could not be created.", {
      stage: failureStage,
      code: "LOG_CREATE_FAILED",
      evidence: { path: filePath },
      cause: error
    });
  }

  try {
    const names = await readdir(directory);
    for (const name of selectLogsToDelete(names, policy.logRetention)) {
      await rm(path.join(directory, name), { force: true });
    }
  } catch (error) {
    throw logFailure("Release log retention could not be applied.", {
      stage: failureStage,
      code: "LOG_RETENTION_FAILED",
      evidence: { directory, retention: policy.logRetention },
      cause: error
    });
  }

  let queue = Promise.resolve();
  let writeError = null;

  function write(event) {
    if (!isRecord(event)) {
      throw new TypeError("Release log event must be an object.");
    }
    const { type, ...rest } = event;
    const record = {
      schemaVersion: policy.jsonSchemaVersion,
      timestamp: dateValue(options.now).toISOString(),
      type: typeof type === "string" && type !== "" ? type : "event",
      ...redactValue(rest, secrets)
    };
    const line = `${JSON.stringify(record)}\n`;
    queue = queue
      .then(() => appendFile(filePath, line, "utf8"))
      .catch((error) => {
        writeError ??= error;
      });
    return queue;
  }

  async function flush() {
    await queue;
    if (writeError !== null) {
      throw logFailure("Release log could not be written.", {
        stage: failureStage,
        code: "LOG_WRITE_FAILED",
        evidence: { path: filePath },
        cause: writeError
      });
    }
    return true;
  }

  return Object.freeze({
    directory,
    fileName,
    path: filePath,
    write,
    flush
  });
}
