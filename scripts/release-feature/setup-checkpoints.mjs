import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { formatDeploymentConfig, validateDeploymentConfig } from "./config.mjs";
import { assertPolicy, POLICY } from "./policy.mjs";

export const SETUP_PROGRESS_VERSION = 1;
export const SETUP_PROGRESS_DIRECTORY = "babylon-game-starter";
export const SETUP_PROGRESS_FILE = "setup-maintainer-state.json";

const CHECKPOINT_STATUSES = new Set(["pending", "complete", "skipped"]);
const VERIFY_STATUSES = new Set(["pass", "fail", "inconclusive"]);

export class SetupProgressError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = "SetupProgressError";
    this.code = options.code ?? "SETUP_PROGRESS_INVALID";
    if (options.cause !== undefined) {
      this.cause = options.cause;
    }
  }
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function timestamp(now) {
  const value = typeof now === "function" ? now() : new Date();
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === "string" && Number.isFinite(Date.parse(value))) {
    return new Date(value).toISOString();
  }
  throw new TypeError("Setup progress clock must return a Date or timestamp.");
}

function freezeCheckpoint(checkpoint) {
  return Object.freeze({
    ...checkpoint,
    instructions: Object.freeze([...checkpoint.instructions]),
    links: Object.freeze(checkpoint.links.map((link) => Object.freeze({ ...link }))),
    verify: Object.freeze({ ...checkpoint.verify })
  });
}

export function setupProgressPath(environment) {
  if (!isRecord(environment) || typeof environment.root !== "string") {
    throw new TypeError("Setup progress requires an environment root.");
  }
  const gitDir =
    typeof environment.gitDir === "string" && environment.gitDir !== ""
      ? environment.gitDir
      : path.join(environment.root, ".git");
  return path.join(gitDir, SETUP_PROGRESS_DIRECTORY, SETUP_PROGRESS_FILE);
}

export function configFingerprint(config, policy = POLICY) {
  assertPolicy(policy);
  const canonical = formatDeploymentConfig(validateDeploymentConfig(config, policy), policy);
  return createHash("sha256").update(canonical).digest("hex");
}

export function buildManualCheckpoints(options = {}) {
  const policy = options.policy ?? POLICY;
  assertPolicy(policy);
  const config = validateDeploymentConfig(options.config, policy);
  const environment = options.environment ?? {};
  const slug =
    typeof environment.repository?.slug === "string" ? environment.repository.slug : null;
  const currentBranch =
    typeof environment.currentBranch === "string" ? environment.currentBranch : null;
  const mainBranch = config.targets.main.branch;
  const checkpoints = [];

  if (config.targets.gh !== undefined) {
    const target = config.targets.gh;
    const links =
      slug === null
        ? []
        : [
            {
              label: "Actions settings",
              url: `https://github.com/${slug}/settings/actions`
            },
            {
              label: "Pages settings",
              url: `https://github.com/${slug}/settings/pages`
            },
            {
              label: "Environment settings",
              url: `https://github.com/${slug}/settings/environments`
            }
          ];
    checkpoints.push(
      freezeCheckpoint({
        id: "github-pages-settings",
        role: "gh",
        title: "Configure GitHub Actions and Pages",
        why: "Repository settings are not copied by a fork, so Actions, the Pages source, and the deployment environment must be set once in GitHub.",
        instructions: [
          slug === null
            ? "Open your fork on GitHub, then open Settings."
            : `Open the ${slug} repository settings on GitHub.`,
          "In Settings, Actions, General, allow GitHub Actions for this repository.",
          target.deployWorkflow === undefined
            ? `In Settings, Pages, set Build and deployment Source to Deploy from a branch, branch ${target.branch}, folder / (root).`
            : "In Settings, Pages, set Build and deployment Source to GitHub Actions.",
          `In Settings, Environments, open or create github-pages and allow deployment branch ${target.branch}.`,
          `Do not allow ${mainBranch} to deploy to github-pages unless you intentionally publish from ${mainBranch}.`,
          target.deployWorkflow === undefined
            ? "No Pages deploy workflow is configured, so the branch itself must contain the publishable site root."
            : `Confirm ${target.deployWorkflow} is present on ${mainBranch}; the release will run it from ${target.branch}.`,
          `The public Pages root must be ${target.urls.join(", ")}.`
        ],
        links,
        verify: { kind: "github-pages", role: "gh" }
      })
    );
  }

  if (config.targets.netlify !== undefined) {
    const target = config.targets.netlify;
    checkpoints.push(
      freezeCheckpoint({
        id: "netlify-site",
        role: "netlify",
        title: "Connect the Netlify site",
        why: "Netlify site creation and repository authorization happen in Netlify, outside this clone.",
        instructions: [
          "Open Netlify and choose Add new site, then Import an existing project.",
          slug === null
            ? "Connect GitHub and select your fork."
            : `Connect GitHub and select ${slug}.`,
          `Set the production branch to ${target.branch}.`,
          `If ${target.branch} is not selectable yet, finish the import from ${mainBranch}, skip this checkpoint for now, run the first release to bootstrap ${target.branch}, then resume the wizard and change the production branch.`,
          "Confirm the build command is npm ci && npm run deploy:prepare && npm run build and the publish directory is dist. The committed netlify.toml already carries these values.",
          `Name the site or attach a custom domain so the public root is exactly ${target.urls.join(", ")}.`,
          "Leave auto publishing enabled so pushes to the production branch deploy."
        ],
        links: [{ label: "Import a Netlify site", url: "https://app.netlify.com/start" }],
        verify: { kind: "public-url", role: "netlify" }
      })
    );
  }

  if (config.targets.render !== undefined) {
    const target = config.targets.render;
    checkpoints.push(
      freezeCheckpoint({
        id: "render-service",
        role: "render",
        title: "Create the Render service",
        why: "Render service creation and repository authorization happen in Render, outside this clone.",
        instructions: [
          "Open Render Blueprints and choose New Blueprint.",
          slug === null
            ? "Connect GitHub and select your fork."
            : `Connect GitHub and select ${slug}.`,
          `Select branch ${target.branch} for the Blueprint.`,
          `If ${target.branch} is not selectable yet, skip this checkpoint for now, run the first release to bootstrap ${target.branch}, then resume the wizard.`,
          "Review render.yaml before applying it: Docker web service, Dockerfile at ./Dockerfile, health check path /, and autoDeploy enabled.",
          `Name the service or attach a custom domain so the public root is exactly ${target.urls.join(", ")}.`,
          `Confirm auto-deploy is enabled for ${target.branch} after the service is created.`
        ],
        links: [
          {
            label: "Render Blueprints",
            url: "https://dashboard.render.com/blueprints"
          }
        ],
        verify: { kind: "public-url", role: "render" }
      })
    );
  }

  const pushInstruction =
    currentBranch === null
      ? `Push the branch containing the config and merge it into ${mainBranch} before the first release.`
      : currentBranch === mainBranch
        ? `Push it with git push origin ${mainBranch}.`
        : `Push it with git push origin ${currentBranch}, then merge ${currentBranch} into ${mainBranch} before the first release.`;
  checkpoints.push(
    freezeCheckpoint({
      id: "commit-config",
      role: null,
      title: "Commit and push the deployment config",
      why: "The release orchestrator reads the committed deployment target config from the source branch.",
      instructions: [
        `Review the change with git status --short -- ${policy.configPath} and git diff -- ${policy.configPath}.`,
        `Stage only the config with git add -- ${policy.configPath}.`,
        'Commit it with git commit -m "Configure deployment targets".',
        pushInstruction
      ],
      links: [],
      verify: { kind: "config-committed", role: null }
    })
  );

  return Object.freeze(checkpoints);
}

function checkpointEntries(checkpoints, previous, sameConfig, now) {
  const entries = {};
  for (const checkpoint of checkpoints) {
    const prior = sameConfig ? previous?.checkpoints?.[checkpoint.id] : null;
    entries[checkpoint.id] = Object.freeze(
      prior ?? {
        status: "pending",
        detail: null,
        updatedAt: timestamp(now)
      }
    );
  }
  return Object.freeze(entries);
}

export function createSetupProgress(options = {}) {
  const policy = options.policy ?? POLICY;
  assertPolicy(policy);
  const config = validateDeploymentConfig(options.config, policy);
  const draftConfig =
    options.draftConfig === null || options.draftConfig === undefined
      ? null
      : validateDeploymentConfig(options.draftConfig, policy);
  const createdAt = timestamp(options.now);
  return Object.freeze({
    version: SETUP_PROGRESS_VERSION,
    configFingerprint: configFingerprint(config, policy),
    config,
    draftConfig,
    checkpoints: checkpointEntries(options.checkpoints ?? [], null, false, options.now),
    createdAt,
    updatedAt: createdAt
  });
}

export function reconcileSetupProgress(progress, options = {}) {
  const policy = options.policy ?? POLICY;
  assertPolicy(policy);
  const config = validateDeploymentConfig(options.config, policy);
  const fingerprint = configFingerprint(config, policy);
  if (progress === null || progress === undefined) {
    return createSetupProgress({
      config,
      draftConfig: options.draftConfig ?? null,
      checkpoints: options.checkpoints ?? [],
      policy,
      now: options.now
    });
  }
  const draftConfig =
    options.draftConfig === undefined
      ? progress.draftConfig
      : options.draftConfig === null
        ? null
        : validateDeploymentConfig(options.draftConfig, policy);
  return Object.freeze({
    version: SETUP_PROGRESS_VERSION,
    configFingerprint: fingerprint,
    config,
    draftConfig,
    checkpoints: checkpointEntries(
      options.checkpoints ?? [],
      progress,
      progress.configFingerprint === fingerprint,
      options.now
    ),
    createdAt: progress.createdAt,
    updatedAt: timestamp(options.now)
  });
}

export function parseSetupProgress(text, policy = POLICY) {
  assertPolicy(policy);
  let value;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new SetupProgressError("Saved wizard progress is not valid JSON.", {
      cause: error
    });
  }
  const invalid = (message) => {
    throw new SetupProgressError(`Saved wizard progress is invalid: ${message}`);
  };
  if (!isRecord(value)) {
    invalid("the root value must be an object.");
  }
  if (value.version !== SETUP_PROGRESS_VERSION) {
    invalid(`version must be ${SETUP_PROGRESS_VERSION}.`);
  }
  if (!/^[a-f0-9]{64}$/.test(value.configFingerprint ?? "")) {
    invalid("configFingerprint must be a SHA-256 hex digest.");
  }
  let config;
  let draftConfig;
  try {
    config = validateDeploymentConfig(value.config, policy);
    draftConfig =
      value.draftConfig === null ? null : validateDeploymentConfig(value.draftConfig, policy);
  } catch (error) {
    throw new SetupProgressError(
      `Saved wizard progress contains an invalid config: ${error.message}`,
      { cause: error }
    );
  }
  if (configFingerprint(config, policy) !== value.configFingerprint) {
    invalid("configFingerprint does not match the saved config.");
  }
  if (!isRecord(value.checkpoints)) {
    invalid("checkpoints must be an object.");
  }
  const checkpoints = {};
  for (const [id, entry] of Object.entries(value.checkpoints)) {
    if (
      !isRecord(entry) ||
      !CHECKPOINT_STATUSES.has(entry.status) ||
      !(entry.detail === null || typeof entry.detail === "string") ||
      !Number.isFinite(Date.parse(entry.updatedAt ?? ""))
    ) {
      invalid(`checkpoint ${id} has an invalid status entry.`);
    }
    checkpoints[id] = Object.freeze({
      status: entry.status,
      detail: entry.detail,
      updatedAt: new Date(entry.updatedAt).toISOString()
    });
  }
  if (
    !Number.isFinite(Date.parse(value.createdAt ?? "")) ||
    !Number.isFinite(Date.parse(value.updatedAt ?? ""))
  ) {
    invalid("createdAt and updatedAt must be timestamps.");
  }
  return Object.freeze({
    version: SETUP_PROGRESS_VERSION,
    configFingerprint: value.configFingerprint,
    config,
    draftConfig,
    checkpoints: Object.freeze(checkpoints),
    createdAt: new Date(value.createdAt).toISOString(),
    updatedAt: new Date(value.updatedAt).toISOString()
  });
}

export async function loadSetupProgress(options = {}) {
  const policy = options.policy ?? POLICY;
  const statePath = options.statePath ?? setupProgressPath(options.environment);
  const readFileImpl = options.readFileImpl ?? readFile;
  try {
    return parseSetupProgress(await readFileImpl(statePath, "utf8"), policy);
  } catch (error) {
    if (error?.code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

export async function saveSetupProgress(options = {}) {
  const statePath = options.statePath ?? setupProgressPath(options.environment);
  const mkdirImpl = options.mkdirImpl ?? mkdir;
  const writeFileImpl = options.writeFileImpl ?? writeFile;
  const renameImpl = options.renameImpl ?? rename;
  const rmImpl = options.rmImpl ?? rm;
  const directory = path.dirname(statePath);
  await mkdirImpl(directory, { recursive: true });
  const tempPath = path.join(
    directory,
    `.${SETUP_PROGRESS_FILE}.tmp-${process.pid}-${randomUUID()}`
  );
  try {
    await writeFileImpl(tempPath, `${JSON.stringify(options.progress, null, 2)}\n`, {
      encoding: "utf8",
      flag: "wx",
      mode: 0o600
    });
    await renameImpl(tempPath, statePath);
  } catch (error) {
    await rmImpl(tempPath, { force: true }).catch(() => {});
    throw error;
  }
  return statePath;
}

export async function clearSetupProgress(options = {}) {
  const statePath = options.statePath ?? setupProgressPath(options.environment);
  const rmImpl = options.rmImpl ?? rm;
  await rmImpl(statePath, { force: true });
  return statePath;
}

function identityStyle() {
  const identity = (text) => text;
  return { bold: identity, ok: identity, warn: identity, error: identity };
}

export function formatManualCheckpoint(checkpoint, index, total, style) {
  const activeStyle = style ?? identityStyle();
  const lines = [
    "",
    activeStyle.bold(`Manual checkpoint ${index + 1} of ${total}: ${checkpoint.title}`),
    checkpoint.why,
    "Do this now:"
  ];
  checkpoint.instructions.forEach((instruction, instructionIndex) => {
    lines.push(`  ${instructionIndex + 1}. ${instruction}`);
  });
  for (const link of checkpoint.links) {
    lines.push(`  ${link.label}: ${link.url}`);
  }
  return `${lines.join("\n")}\n`;
}

function normalizeVerifyResult(result) {
  if (!isRecord(result) || !VERIFY_STATUSES.has(result.status)) {
    return {
      status: "fail",
      detail: "The automatic recheck returned an invalid result."
    };
  }
  return {
    status: result.status,
    detail:
      typeof result.detail === "string" && result.detail !== ""
        ? result.detail
        : result.status === "pass"
          ? "Verified."
          : "Not verified yet."
  };
}

export async function runManualCheckpoints(options = {}) {
  const checkpoints = options.checkpoints ?? [];
  const ask = options.ask;
  const write = options.write ?? (() => {});
  const verify = options.verify;
  const save = options.save ?? (async () => {});
  const style = options.style ?? identityStyle();
  if (typeof ask !== "function") {
    throw new TypeError("Manual checkpoints require an ask function.");
  }
  if (typeof verify !== "function") {
    throw new TypeError("Manual checkpoints require a verify function.");
  }

  let progress = options.progress;
  const setStatus = async (checkpoint, status, detail) => {
    progress = Object.freeze({
      ...progress,
      checkpoints: Object.freeze({
        ...progress.checkpoints,
        [checkpoint.id]: Object.freeze({
          status,
          detail,
          updatedAt: timestamp(options.now)
        })
      }),
      updatedAt: timestamp(options.now)
    });
    await save(progress);
  };
  const summary = () => {
    const results = checkpoints.map((checkpoint) => ({
      id: checkpoint.id,
      title: checkpoint.title,
      status: progress.checkpoints[checkpoint.id]?.status ?? "pending",
      detail: progress.checkpoints[checkpoint.id]?.detail ?? null
    }));
    return Object.freeze({
      complete: results.filter((result) => result.status === "complete").length,
      skipped: results.filter((result) => result.status === "skipped").length,
      pending: results.filter((result) => result.status === "pending").length,
      results: Object.freeze(results.map((result) => Object.freeze(result)))
    });
  };
  const check = async (checkpoint) => {
    try {
      return normalizeVerifyResult(await verify(checkpoint));
    } catch (error) {
      return {
        status: "fail",
        detail: `Automatic recheck failed: ${error.message}`
      };
    }
  };

  for (let index = 0; index < checkpoints.length; index += 1) {
    const checkpoint = checkpoints[index];
    const priorStatus = progress.checkpoints[checkpoint.id]?.status ?? "pending";
    write(
      `\n${style.bold(`Checkpoint ${index + 1} of ${checkpoints.length}: ${checkpoint.title}`)}\n`
    );
    write("Rechecking automatically...\n");
    let result = await check(checkpoint);
    if (result.status === "pass") {
      await setStatus(checkpoint, "complete", result.detail);
      write(`${style.ok("[ok]")} ${result.detail}\n`);
      continue;
    }
    if (result.status === "inconclusive" && priorStatus === "complete") {
      write(`${style.ok("[ok]")} Previously completed. ${result.detail}\n`);
      continue;
    }
    if (priorStatus !== "pending") {
      await setStatus(checkpoint, "pending", result.detail);
    }

    write(formatManualCheckpoint(checkpoint, index, checkpoints.length, style));
    while (true) {
      write(
        result.status === "inconclusive"
          ? `${style.warn("[!]")} ${result.detail}\n`
          : `${style.warn("[!]")} Not verified yet: ${result.detail}\n`
      );
      const prompt =
        result.status === "inconclusive"
          ? "Choose [d] mark done, [r] recheck, [s] skip for now, [e] edit config, or [q] quit and resume later [r]: "
          : "Press Enter or [r] to recheck, [s] skip for now, [e] edit config, or [q] quit and resume later [r]: ";
      const answer = await ask(prompt);
      if (answer === null || answer === undefined) {
        await save(progress);
        return Object.freeze({
          outcome: "paused",
          reason: "input-ended",
          progress,
          summary: summary()
        });
      }
      const choice = String(answer).trim().toLowerCase();
      if (choice === "" || choice === "r" || choice === "recheck") {
        write("Rechecking automatically...\n");
        result = await check(checkpoint);
        if (result.status === "pass") {
          await setStatus(checkpoint, "complete", result.detail);
          write(`${style.ok("[ok]")} ${result.detail}\n`);
          break;
        }
        continue;
      }
      if (
        result.status === "inconclusive" &&
        (choice === "d" || choice === "done" || choice === "mark done")
      ) {
        const detail = `Marked done after an inconclusive recheck: ${result.detail}`;
        await setStatus(checkpoint, "complete", detail);
        write(`${style.ok("[ok]")} ${detail}\n`);
        break;
      }
      if (choice === "s" || choice === "skip") {
        await setStatus(checkpoint, "skipped", result.detail);
        write("Skipped for now. Resume the wizard to return to it.\n");
        break;
      }
      if (choice === "e" || choice === "edit") {
        await save(progress);
        return Object.freeze({
          outcome: "edit",
          reason: "edit-config",
          progress,
          summary: summary()
        });
      }
      if (choice === "q" || choice === "quit") {
        await save(progress);
        return Object.freeze({
          outcome: "paused",
          reason: "quit",
          progress,
          summary: summary()
        });
      }
      write(
        `${style.warn("[!]")} Enter ${result.status === "inconclusive" ? "d, r, s, e, or q" : "r, s, e, or q"}.\n`
      );
    }
  }

  return Object.freeze({
    outcome: "complete",
    reason: "finished",
    progress,
    summary: summary()
  });
}
