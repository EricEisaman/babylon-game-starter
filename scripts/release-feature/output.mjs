import { POLICY, slugifyTag } from "./policy.mjs";
import { redactText } from "./runner.mjs";

export class ReleaseFailure extends Error {
  constructor(options) {
    super(options.message);
    this.name = "ReleaseFailure";
    this.stage = options.stage;
    this.code = options.code ?? "RELEASE_FAILED";
    this.instructions = Object.freeze([...(options.instructions ?? [])]);
    this.evidence = Object.freeze({ ...(options.evidence ?? {}) });
    this.stateChanged = Object.freeze([...(options.stateChanged ?? [])]);
    this.cause = options.cause;
    if (!Object.hasOwn(POLICY.exitCodes, this.stage)) {
      throw new TypeError(`Unknown release stage: ${this.stage}`);
    }
  }

  get exitCode() {
    return POLICY.exitCodes[this.stage];
  }
}

export function shouldUseColor(options = {}) {
  const env = options.env ?? process.env;
  if (options.json === true || Object.hasOwn(env, "NO_COLOR")) {
    return false;
  }
  if (env.TERM === "dumb") {
    return false;
  }
  if (env.FORCE_COLOR !== undefined && env.FORCE_COLOR !== "0") {
    return true;
  }
  return options.isTTY === true;
}

export function redactValue(value, secrets = []) {
  if (typeof value === "string") {
    return redactText(value, secrets);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, secrets));
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactText(value.message, secrets)
    };
  }
  if (value !== null && typeof value === "object") {
    const redacted = {};
    for (const [key, child] of Object.entries(value)) {
      redacted[key] = /token|password|secret|authorization|api[_-]?key/i.test(key)
        ? "[redacted]"
        : redactValue(child, secrets);
    }
    return redacted;
  }
  return value;
}

function heading(text, color, code) {
  return color ? `\u001b[${code}m${text}\u001b[0m` : text;
}

function formatEvidenceValue(value) {
  if (Array.isArray(value)) {
    return value.join(", ");
  }
  if (value !== null && typeof value === "object") {
    return JSON.stringify(value);
  }
  return String(value);
}

export function formatFailure(failure, options = {}) {
  const color = options.color ?? false;
  const stage = failure.stage ?? "preflight";
  const instructions = failure.instructions ?? [];
  const evidence = redactValue(failure.evidence ?? {}, options.secrets ?? []);
  const stateChanged = failure.stateChanged ?? [];
  const lines = [
    heading("RELEASE FAILED", color, "31;1"),
    `Stage: ${stage}`,
    `Problem: ${redactText(failure.message, options.secrets ?? [])}`,
    `Exit code: ${failure.exitCode ?? POLICY.exitCodes[stage]}`,
    `State changed: ${stateChanged.length === 0 ? "none" : stateChanged.join(", ")}`
  ];
  if (Object.keys(evidence).length > 0) {
    lines.push("Evidence:");
    for (const [key, value] of Object.entries(evidence)) {
      lines.push(`- ${key}: ${formatEvidenceValue(value)}`);
    }
  }
  if (instructions.length > 0) {
    lines.push("What to do:");
    instructions.forEach((instruction, index) => {
      lines.push(
        `${index + 1}. ${redactText(instruction, options.secrets ?? [])}`
      );
    });
  }
  return `${lines.join("\n")}\n`;
}

export function formatPlan(plan, options = {}) {
  const color = options.color ?? false;
  const title = plan.dryRun ? "DRY RUN RELEASE PLAN" : "RELEASE PLAN";
  const lines = [
    heading(title, color, "36;1"),
    `Repository: ${plan.repository.slug}`,
    `Remote: ${plan.remote}`,
    `Source: ${plan.source.branch} @ ${plan.source.sha}`,
    `Tag: ${plan.tag}`,
    `Lock: ${plan.lockRef}`,
    "Targets:"
  ];
  for (const target of plan.targets) {
    lines.push(`- ${target.role}: ${target.branch}`);
    for (const url of target.urls ?? []) {
      lines.push(`  URL: ${url}`);
    }
    if (target.deployWorkflow) {
      lines.push(`  Deploy workflow: ${target.deployWorkflow}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

export function formatSuccess(summary, options = {}) {
  const color = options.color ?? false;
  const title = summary.dryRun ? "DRY RUN COMPLETE" : "RELEASE COMPLETE";
  const lines = [
    heading(title, color, "32;1"),
    `Repository: ${summary.repository.slug}`,
    `Source: ${summary.source.branch} @ ${summary.source.sha}`,
    `Tag: ${summary.tag}`,
    `Targets: ${summary.targets.map((target) => target.role).join(", ")}`
  ];
  if (summary.smokeUrls?.length > 0) {
    lines.push(`Smoke URLs passed: ${summary.smokeUrls.length}`);
  }
  return `${lines.join("\n")}\n`;
}

export function createEventWriter(options = {}) {
  const write = options.write ?? ((text) => process.stdout.write(text));
  const now = options.now ?? (() => new Date());
  const secrets = options.secrets ?? [];
  const json = options.json ?? false;
  const color = options.color ?? false;

  return function writeEvent(event) {
    const timestampValue = now();
    const timestamp =
      timestampValue instanceof Date
        ? timestampValue.toISOString()
        : String(timestampValue);
    if (json) {
      const { type, ...rest } = event;
      write(
        `${JSON.stringify({
          schemaVersion: POLICY.jsonSchemaVersion,
          timestamp,
          type,
          ...redactValue(rest, secrets)
        })}\n`
      );
      return;
    }
    const stage = event.stage ? `[${event.stage}] ` : "";
    const message = redactText(event.message ?? event.type, secrets);
    write(`${heading(`${stage}${message}`, color, "36")}\n`);
  };
}

export function logFileName(date, tag) {
  const timestamp = date
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
  return `${timestamp}-${slugifyTag(tag)}.log`;
}

export function selectLogsToDelete(fileNames, retention = POLICY.logRetention) {
  const logs = fileNames
    .filter((name) => /^\d{8}T\d{6}Z-.+\.log$/.test(name))
    .sort()
    .reverse();
  return logs.slice(retention);
}
